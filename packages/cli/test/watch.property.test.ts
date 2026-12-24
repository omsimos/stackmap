import * as fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CliError } from '../src/io';
import { watchFile, type FileWatch } from '../src/watch';
import type { Content } from '../verify/watch.tla';

type Notify = (event: string, name: string | null) => void;
/** One file and one directory watcher, as `watchFile` sees them. */
const host = vi.hoisted(() => ({
  content: 'a',
  notify: null as Notify | null,
  poll: null as (() => void) | null,
  fail: null as ((e: Error) => void) | null,
  refuse: null as Error | null,
  open: 0,
}));

vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  readFileSync: () => {
    if (host.content === 'gone') throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return host.content;
  },
  watch: (_dir: string, notify: Notify) => {
    if (host.refuse) throw host.refuse;
    host.open++;
    host.notify = notify;
    return {
      on: (_event: 'error', listener: (e: Error) => void) => (host.fail = listener),
      close: () => {
        host.open--;
        host.notify = null;
      },
    };
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('setInterval', (poll: () => void) => (host.poll = poll));
  vi.stubGlobal('clearInterval', () => (host.poll = null));
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A run that failed leaves its watcher open, which must not reach the next one. */
const freshHost = () => {
  vi.clearAllTimers();
  Object.assign(host, { content: 'a', notify: null, poll: null, fail: null, refuse: null, open: 0 });
};

const DEBOUNCE = 100;
const PATH = '/d/d.json';

const contentOf = (read: () => string) => {
  try {
    return read();
  } catch {
    return 'gone';
  }
};

type Step = { save: Content; heard: boolean } | 'notify' | 'poll' | 'debounced' | 'finish' | 'fail' | 'close' | 'neighbour saves';
const save = fc.record({ save: fc.constantFrom<Content>('a', 'b', 'gone'), heard: fc.boolean() });
const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: save },
  { weight: 9, arbitrary: fc.constantFrom<Step>('notify', 'notify', 'poll', 'debounced', 'debounced', 'finish', 'finish', 'fail', 'neighbour saves') },
  { weight: 1, arbitrary: fc.constant<Step>('close') },
);
/** A save seen through to the end of a build: single steps alone seldom get as far as a second one. */
const round = fc.tuple(save, fc.constantFrom<Step>('finish', 'fail')).map(([s, end]): Step[] => [s, s.heard ? 'notify' : 'poll', 'debounced', end]);
const steps = fc.array(fc.oneof(step.map((s) => [s]), round), { maxLength: 20, size: 'max' }).map((parts) => parts.flat());

async function begin() {
  vi.resetModules();
  const model = await import('../verify/watch.tla');
  freshHost();
  let settle: { resolve: () => void; reject: (e: Error) => void } | null = null;
  const real = { shown: null as string | null, builds: 0, concurrent: 0, errors: [] as string[] };
  const rebuild = (given: () => string) => {
    const read = contentOf(given);
    real.builds++;
    expect(++real.concurrent).toBe(1);
    return new Promise<void>((resolve, reject) => {
      const end = (then: () => void) => () => {
        real.shown = read;
        real.concurrent--;
        settle = null;
        then();
      };
      settle = { resolve: end(resolve), reject: (e) => end(() => reject(e))() };
    });
  };
  const watch: FileWatch = watchFile(PATH, rebuild, (e) => real.errors.push(e.message));
  model.start();
  return { model, real, watch, build: () => settle };
}

it('does what its model does, in every order of saves, events, debounces, builds and close', async () => {
  await fc.assert(
    fc.asyncProperty(steps, async (steps) => {
      const { model, real, watch, build } = await begin();
      let pending = false;
      let failures = 0;
      for (const s of steps) {
        if (typeof s === 'object') {
          const before = model.state().saves;
          model.save(s.save, s.heard);
          host.content = model.state().disk;
          const saved = !model.state().closed && model.state().saves > before;
          pending ||= saved && s.heard;
        } else if (s === 'notify') {
          if (pending) host.notify?.('rename', failures % 2 ? null : 'd.json');
          pending = false;
          model.notify();
        } else if (s === 'poll') {
          host.poll?.();
          model.poll();
        } else if (s === 'debounced') {
          await vi.advanceTimersByTimeAsync(DEBOUNCE);
          model.debounced();
        } else if (s === 'finish' || s === 'fail') {
          if (s === 'fail' && build()) failures++;
          if (s === 'fail') build()?.reject(new Error('boom'));
          else build()?.resolve();
          await vi.advanceTimersByTimeAsync(0);
          model.finish();
        } else if (s === 'neighbour saves') host.notify?.('change', 'other.json');
        else if (!model.state().closed) {
          void watch.close();
          pending = false;
          model.close();
        }
        model.check();
        const { shown, building, builds } = model.state();
        expect({ shown: real.shown, building: build() !== null, builds: real.builds }).toEqual({ shown, building, builds });
      }
      expect(real.errors).toEqual(Array.from({ length: failures }, () => 'rebuild failed: boom'));
      if (!model.state().closed) void watch.close();
      expect([host.open, host.poll]).toEqual([0, null]);
    }),
    { numRuns: 400 },
  );
});

it('ends on the last save; close settles only once nothing is building, and nothing builds after it', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.record({ content: fc.constantFrom('a', 'b', 'c', 'gone'), gap: fc.nat(250), build: fc.nat(400) }), { maxLength: 8 }), async (saves) => {
      freshHost();
      let shown: string | null = null;
      let building = 0;
      let next = 0;
      const watch = watchFile(
        PATH,
        async (given) => {
          const read = contentOf(given);
          building++;
          await new Promise((r) => setTimeout(r, saves[next++ % saves.length]?.build ?? 0));
          building--;
          shown = read;
        },
        () => {},
      );
      for (const { content, gap } of saves) {
        host.content = content;
        host.notify?.('change', 'd.json');
        await vi.advanceTimersByTimeAsync(gap);
      }
      const last = saves.at(-1)?.gap ?? 0;
      if (last >= DEBOUNCE) {
        await vi.runAllTimersAsync();
        expect(shown).toBe(host.content);
      }
      let buildsWhenClosed = -1;
      host.content = 'saved while closing';
      host.notify?.('change', 'd.json');
      void watch.close().then(() => {
        buildsWhenClosed = next;
        expect(building).toBe(0);
      });
      await vi.runAllTimersAsync();
      expect(buildsWhenClosed).toBe(next);
      expect([host.open, host.poll]).toEqual([0, null]);
      expect(vi.getTimerCount()).toBe(0);
    }),
    { numRuns: 200 },
  );
});

it('gives each build what it compared, so the last one shows what is on disk whenever another program writes', async () => {
  const contents = fc.constantFrom('a', 'b', '', 'gone');
  await fc.assert(
    fc.asyncProperty(fc.array(fc.record({ save: contents, during: fc.option(contents), after: contents }), { minLength: 1, maxLength: 5 }), async (saves) => {
      freshHost();
      let shown = '';
      let next: { during: string | null; after: string } | undefined;
      const watch = watchFile(
        PATH,
        async (read) => {
          if (next && next.during !== null) host.content = next.during;
          shown = contentOf(read);
          if (next) host.content = next.after;
          next = undefined;
        },
        () => {},
      );
      await watch.ready;
      for (const s of saves) {
        host.content = s.save;
        next = s;
        host.notify?.('change', 'd.json');
        await vi.runAllTimersAsync();
        host.notify?.('change', 'd.json');
        await vi.runAllTimersAsync();
        expect(shown).toBe(host.content);
      }
      await watch.close();
    }),
  );
});

it('rebuilds once for a burst of saves less than 100 ms apart', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(fc.nat(DEBOUNCE - 1), { minLength: 1, maxLength: 20 }), async (gaps) => {
      freshHost();
      let builds = 0;
      const watch = watchFile(PATH, async () => void builds++, () => {});
      await watch.ready;
      for (const [i, gap] of gaps.entries()) {
        host.content = `save ${i}`;
        host.notify?.('change', 'd.json');
        await vi.advanceTimersByTimeAsync(gap);
      }
      await vi.runAllTimersAsync();
      expect(builds).toBe(2);
      await watch.close();
    }),
  );
});

it('says plainly at the start why a folder cannot be watched, and goes on noticing saves when it stops being watched later', async () => {
  await fc.assert(
    fc.asyncProperty(fc.constantFrom('ENOENT', 'EACCES', 'ENOSPC', 'EMFILE', 'EPERM'), async (code) => {
      freshHost();
      const error = Object.assign(new Error(`${code}: watch '/d'`), { code });
      host.refuse = error;
      let builds = 0;
      const attempt = () => watchFile(PATH, async () => void builds++, () => {});
      expect(attempt).toThrow(CliError);
      expect(attempt).toThrow(`cannot watch /d: ${code}`);
      expect(builds).toBe(0);
      host.refuse = null;
      const errors: string[] = [];
      const watch = watchFile(PATH, async () => void builds++, (e) => errors.push(e.message));
      await watch.ready;
      host.fail!(error);
      host.content = 'b';
      host.poll!();
      await vi.advanceTimersByTimeAsync(DEBOUNCE);
      expect([builds, errors]).toEqual([2, []]);
      await watch.close();
    }),
  );
});
