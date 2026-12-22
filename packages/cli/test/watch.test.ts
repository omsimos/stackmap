import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchFile, type FileWatch } from '../src/watch';

let dir: string;
let file: string;
let watch: FileWatch | undefined;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

let saves = 0;
/**
 * Saves new content until `calls` reaches `count`: macOS can drop an event for a write right after the watch started,
 * so one write is not enough to prove the watcher saw it.
 */
async function saveUntil(calls: () => number, count: number) {
  const deadline = Date.now() + 8000;
  while (calls() < count) {
    if (Date.now() > deadline) throw new Error(`still ${calls()} of ${count} calls after 8 s`);
    writeFileSync(file, `save ${saves++}`);
    await pause(250);
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stackmap-watch-'));
  file = join(dir, 'd.json');
  writeFileSync(file, 'one');
});
afterEach(async () => {
  await watch?.close();
  watch = undefined;
  rmSync(dir, { recursive: true, force: true });
});

it('rebuilds once at start and once per changed save', async () => {
  const rebuild = vi.fn(async () => {});
  watch = watchFile(file, rebuild, () => {});
  await watch.ready;
  expect(rebuild).toHaveBeenCalledTimes(1);
  await saveUntil(() => rebuild.mock.calls.length, 2);
});

it('skips a save that leaves the bytes unchanged', async () => {
  const rebuild = vi.fn(async () => {});
  watch = watchFile(file, rebuild, () => {});
  await watch.ready;
  await saveUntil(() => rebuild.mock.calls.length, 2);
  writeFileSync(file, readFileSync(file));
  await pause(300);
  expect(rebuild).toHaveBeenCalledTimes(2);
});

it('reports a rebuild that throws through onError without stopping', async () => {
  const rebuild = vi.fn(async () => {});
  const onError = vi.fn();
  watch = watchFile(file, rebuild, onError);
  await watch.ready;
  rebuild.mockRejectedValueOnce(new Error('boom'));
  await saveUntil(() => onError.mock.calls.length, 1);
  expect((onError.mock.calls[0]?.[0] as Error).message).toContain('boom');
  const before = rebuild.mock.calls.length;
  await saveUntil(() => rebuild.mock.calls.length, before + 1);
});

it('notices a save however the path names the file, and however it is saved', async () => {
  const names: Record<string, (folder: string) => string> = {
    'its own name': (folder) => join(folder, 'docs', 'd.json'),
    'a link to it': (folder) => (symlinkSync(join('docs', 'd.json'), join(folder, 'latest.json')), join(folder, 'latest.json')),
    'a link to a link': (folder) => {
      symlinkSync(join('docs', 'd.json'), join(folder, 'v3.json'));
      symlinkSync('v3.json', join(folder, 'latest.json'));
      return join(folder, 'latest.json');
    },
    'a linked folder': (folder) => (symlinkSync('docs', join(folder, 'current')), join(folder, 'current', 'd.json')),
    'a linked folder and back up': (folder) => (symlinkSync(join('docs', 'sub'), join(folder, 'deep')), `${folder}/deep/../d.json`),
    'another case, where the disk ignores it': (folder) => {
      const other = join(folder, 'docs', 'D.JSON');
      return existsSync(other) ? other : join(folder, 'docs', 'd.json');
    },
  };
  const plant = (docs: string, content: string) => {
    mkdirSync(join(docs, 'sub'), { recursive: true });
    writeFileSync(join(docs, 'd.json'), content);
  };
  const changes: Record<string, (folder: string, content: string) => void | Promise<void>> = {
    'in place': (folder, content) => writeFileSync(join(folder, 'docs', 'd.json'), content),
    'by rename': (folder, content) => {
      writeFileSync(join(folder, 'docs', 'new'), content);
      renameSync(join(folder, 'docs', 'new'), join(folder, 'docs', 'd.json'));
    },
    'in a folder deleted and made again': async (folder, content) => {
      rmSync(join(folder, 'docs'), { recursive: true });
      await pause(700);
      plant(join(folder, 'docs'), content);
    },
    'in a folder that takes the place of the first': (folder, content) => {
      plant(join(folder, content), content);
      renameSync(join(folder, 'docs'), join(folder, `before ${content}`));
      renameSync(join(folder, content), join(folder, 'docs'));
    },
    'where its link now points': (folder, content) => {
      const next = join(folder, `for ${content}`);
      plant(next, content);
      const links = { 'latest.json': join(next, 'd.json'), current: next, deep: join(next, 'sub') };
      const moved = Object.entries(links).filter(([link]) => existsSync(join(folder, link)));
      for (const [link, target] of moved) {
        rmSync(join(folder, link));
        symlinkSync(target, join(folder, link));
      }
      if (!moved.length) writeFileSync(join(folder, 'docs', 'd.json'), content);
    },
  };
  const cases = Object.keys(names).flatMap((name) => Object.keys(changes).map((change) => ({ name, change })));
  const shown = await Promise.all(
    cases.map(async ({ name, change }, i) => {
      const folder = join(dir, `${i}`);
      plant(join(folder, 'docs'), 'one');
      const path = names[name]!(folder);
      let last = '';
      const watched = watchFile(
        path,
        async (read) => {
          try {
            last = read();
          } catch {
            last = 'gone';
          }
        },
        () => {},
      );
      await watched.ready;
      await pause(100);
      for (const content of ['two', 'three']) {
        await changes[change]!(folder, content);
        await pause(1500);
      }
      await watched.close();
      return { name, change, last };
    }),
  );
  expect(shown).toEqual(cases.map((c) => ({ ...c, last: 'three' })));
});

it('notices a save when it runs inside a folder that is deleted and made again', async () => {
  const [from, docs] = [process.cwd(), join(dir, 'docs')];
  mkdirSync(docs);
  writeFileSync(join(docs, 'd.json'), 'one');
  process.chdir(docs);
  try {
    let last = '';
    watch = watchFile(
      'd.json',
      async (read) => {
        try {
          last = read();
        } catch (e) {
          last = (e as Error).message;
        }
      },
      () => {},
    );
    await watch.ready;
    rmSync(docs, { recursive: true });
    await expect.poll(() => last, { timeout: 4000 }).toBe('cannot read d.json: ENOENT');
    mkdirSync(docs);
    writeFileSync(join(docs, 'd.json'), 'two');
    await expect.poll(() => last, { timeout: 4000 }).toBe('two');
    await watch.close();
  } finally {
    process.chdir(from);
  }
});

it('watches from a working directory that is gone already, where the file cannot be read', async () => {
  const cwd = vi.spyOn(process, 'cwd').mockImplementation(() => {
    throw new Error('ENOENT: process.cwd failed');
  });
  let message = '';
  try {
    watch = watchFile(
      'no such file.json',
      async (read) => {
        try {
          read();
        } catch (e) {
          message = (e as Error).message;
        }
      },
      () => {},
    );
    await watch.ready;
  } finally {
    cwd.mockRestore();
  }
  expect(message).toBe('cannot read no such file.json: ENOENT');
});

it('keeps watching after the file is deleted and recreated', async () => {
  const rebuild = vi.fn(async () => {});
  watch = watchFile(file, rebuild, () => {});
  await watch.ready;
  await saveUntil(() => rebuild.mock.calls.length, 2);
  unlinkSync(file);
  await expect.poll(() => rebuild.mock.calls.length, { timeout: 4000 }).toBe(3);
  await saveUntil(() => rebuild.mock.calls.length, 4);
});
