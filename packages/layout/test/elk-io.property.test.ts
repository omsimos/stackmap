import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import ElkApi from 'elkjs/lib/elk-api.js';
import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElk } from '../src/elk';
import { runChild, threadPort } from '../src/elk-io';

interface Answer {
  data: { id: number; error?: Error; layout?: string };
}

describe('a thread that lays out graphs', () => {
  /** Requests, and the answers and deaths they meet, in any order. */
  const step = fc.oneof(
    { weight: 3, arbitrary: fc.record({ type: fc.constant('ask' as const) }) },
    { weight: 3, arbitrary: fc.record({ type: fc.constantFrom('answer' as const, 'refuse' as const), which: fc.nat() }) },
    { weight: 1, arbitrary: fc.record({ type: fc.constantFrom('error' as const, 'exit' as const) }) },
  );

  const fakeThread = () => Object.assign(new EventEmitter(), { postMessage() {}, terminate() {} });
  const reasons = { error: 'out of memory', exit: 'ELK thread stopped (exit code 1)' };
  const stop = (thread: EventEmitter, how: keyof typeof reasons) => thread.emit(how, how === 'error' ? new Error(reasons.error) : 1);

  it('settles every request once, with its own answer or with why the thread stopped, those made after that included', () =>
    fc.assert(
      fc.property(fc.array(step, { maxLength: 14 }), fc.constantFrom('error' as const, 'exit' as const), (steps, end) => {
        const thread = fakeThread();
        const port = threadPort(thread);
        const answers = new Map<number, Answer['data'][]>();
        port.onmessage = ({ data }) => void answers.get((data as Answer['data']).id)!.push(data as Answer['data']);
        const waiting: number[] = [];
        const expected = new Map<number, string>();
        let stopped = '';
        let gone = false;
        const die = (how: 'error' | 'exit') => {
          if (gone) return;
          gone = how === 'exit';
          stopped ||= reasons[how];
          for (const id of waiting.splice(0)) expected.set(id, stopped);
          stop(thread, how);
        };
        for (const s of steps) {
          if (s.type === 'ask') {
            const id = answers.size;
            answers.set(id, []);
            if (stopped) expected.set(id, stopped);
            else waiting.push(id);
            port.postMessage({ id });
          } else if (!('which' in s)) die(s.type);
          else if (waiting.length) {
            const [id] = waiting.splice(s.which % waiting.length, 1) as [number];
            expected.set(id, s.type === 'answer' ? `layout ${id}` : `refused ${id}`);
            thread.emit('message', s.type === 'answer' ? { id, layout: `layout ${id}` } : { id, error: { message: `refused ${id}` } });
          }
        }
        die(end);
        for (const [id, got] of answers) {
          expect(got).toHaveLength(1);
          expect(got[0]!.error instanceof Error ? got[0]!.error.message : got[0]!.layout).toBe(expected.get(id));
        }
      }),
      { numRuns: 1000 },
    ));

  it('fails the layouts asked of it when it stops, and nothing no one waits for', () =>
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 1, max: 3 }), fc.constantFrom('error' as const, 'exit' as const), async (before, after, how) => {
        const unhandled: unknown[] = [];
        const note = (reason: unknown) => void unhandled.push(reason);
        process.on('unhandledRejection', note);
        const thread = fakeThread();
        const elk = new ElkApi({ workerFactory: () => threadPort(thread) as never });
        const ask = (count: number) => Array.from({ length: count }, () => elk.layout({ id: 'root' }).then(() => 'laid out', (e: Error) => e.message));
        const early = ask(before);
        stop(thread, how);
        expect(await Promise.all([...early, ...ask(after)])).toEqual(Array(before + after).fill(reasons[how]));
        await new Promise(setImmediate);
        process.off('unhandledRejection', note);
        expect(unhandled).toEqual([]);
      }),
      { numRuns: 60 },
    ));
});

describe('a child process that lays out a graph', () => {
  const fakeChild = () => Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() });
  const printed = fc.oneof(
    fc.dictionary(fc.constantFrom('id', 'x', 'width'), fc.oneof(fc.integer(), fc.constantFrom('größe', '日本'))).map((graph) => JSON.stringify(graph)),
    fc.constantFrom('', '{"id":', 'Segmentation fault'),
  );
  /** In pieces, as a pipe delivers it: cut anywhere, inside a character too. */
  const write = (stream: PassThrough, text: string, cuts: number[]) => {
    const bytes = Buffer.from(text);
    const marks = [0, ...cuts.map((c) => Math.min(c, bytes.length)).sort((a, b) => a - b), bytes.length];
    marks.slice(1).forEach((to, i) => stream.write(bytes.subarray(marks[i], to)));
  };
  const parsed = (text: string) => {
    try {
      return { value: JSON.parse(text) as unknown };
    } catch {
      return null;
    }
  };

  it('settles once: with the graph it printed if it ended well, and with the first thing that went wrong if not', () =>
    fc.assert(
      fc.property(
        fc.record({
          out: printed,
          cuts: fc.array(fc.nat(40), { maxLength: 3 }),
          said: fc.constantFrom('', 'stack overflow\n', 'mémoire épuisée\n'),
          brokenPipe: fc.boolean(),
          failsToStart: fc.boolean(),
          end: fc.constantFrom({ code: 0, signal: null }, { code: 1, signal: null }, { code: null, signal: 'SIGKILL' }, { code: null, signal: 'SIGSEGV' }),
        }),
        async ({ out, cuts, said, brokenPipe, failsToStart, end }) => {
          const child = fakeChild();
          const settled: string[] = [];
          const done = runChild(child as unknown as ChildProcessWithoutNullStreams, '{}').then(
            (graph) => settled.push(`graph ${JSON.stringify(graph)}`),
            (e: Error) => settled.push(`failed: ${e.message}`),
          );
          if (brokenPipe) child.stdin.emit('error', new Error('write EPIPE'));
          if (failsToStart) child.emit('error', new Error('spawn ENOENT'));
          write(child.stdout, out, cuts);
          write(child.stderr, said, cuts);
          await new Promise(setImmediate);
          child.emit('close', end.code, end.signal);
          await done;
          const graph = parsed(out);
          const ended =
            end.code === 0 ? (graph ? `graph ${JSON.stringify(graph.value)}` : 'failed: ELK answered with invalid JSON') : `failed: ${said.trim() || (end.signal ? `ELK was killed by ${end.signal}` : 'ELK exited with code 1')}`;
          expect(settled).toHaveLength(1);
          expect(settled[0]!.startsWith(failsToStart ? 'failed: spawn ENOENT' : ended), settled[0]).toBe(true);
        },
      ),
      { numRuns: 500 },
    ));

  afterEach(() => void vi.unstubAllGlobals());

  // Windows has no such child: a large graph is laid out in-process there.
  it.skipIf(process.platform === 'win32')('is stopped by the clean-up, however many are still at work', () =>
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 4 }), async (count) => {
        // Bun's globals, which choose the child process.
        vi.stubGlobal('self', globalThis);
        vi.stubGlobal('Worker', class {});
        const { elk, dispose } = createElk(true);
        const layouts = Array.from({ length: count }, () => elk.layout({ id: 'root', children: [], edges: [] }).then(() => 'laid out', (e: Error) => e.message));
        dispose();
        expect(await Promise.all(layouts)).toEqual(layouts.map(() => 'ELK was killed by SIGTERM'));
      }),
      { numRuns: 4 },
    ));
});
