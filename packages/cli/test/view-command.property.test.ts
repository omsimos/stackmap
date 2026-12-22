import * as fc from 'fast-check';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DIAGRAM_KINDS, isLaneKind, type DiagramDraft } from '@stackmap/core';
import { viewGate } from '../src/view-gate';
import type { ViewOptions, ViewRun } from '../src/view/index';
import { node24 } from './view/node24';

const watcher = vi.hoisted(() => ({ open: 0 }));
vi.mock('../src/watch', () => ({
  watchFile: () => {
    watcher.open++;
    return { ready: Promise.resolve(), close: async () => void watcher.open-- };
  },
}));

const draft: DiagramDraft = { kind: 'architecture', title: 'T', nodes: [{ id: 'a', type: 'service', card: { title: 'A' } }], edges: [] };

describe.skipIf(!node24)('viewCommand', () => {
  let viewCommand: typeof import('../src/view/index').viewCommand;
  let createTestApp: typeof import('tui').createTestApp;
  beforeAll(async () => {
    ({ viewCommand } = await import('../src/view/index'));
    ({ createTestApp } = await import('tui'));
  });
  beforeEach(() => {
    watcher.open = 0;
  });

  type End = 'q' | 'ctrl+c' | 'refuses to start' | 'crashes';
  it('stops watching however the app ends, and a quit key stops the app without ending the process', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<End>('q', 'ctrl+c', 'refuses to start', 'crashes'), fc.boolean(), async (end, watch) => {
        let settle = (_code: number) => {};
        const exit = vi.fn(() => settle(0));
        const stop = vi.fn(() => settle(0));
        const runner: ViewOptions['runner'] = (o) => {
          if (end === 'refuses to start') throw new Error(end);
          const app = createTestApp({ ...o, columns: 100, rows: 20 });
          const done = new Promise<number>((resolve, reject) => {
            settle = resolve;
            if (end === 'crashes') reject(new Error(end));
            else queueMicrotask(() => app.press(end));
          });
          const run: ViewRun & { exit: () => void } = { redraw: () => {}, stop, exit, done: () => done };
          return run;
        };
        const options: ViewOptions = { watch, print: false, theme: 'dark', stdin: process.stdin, stdout: process.stdout, env: {}, runner };
        const result = await viewCommand('d.json', watch ? null : draft, options).catch((e: Error) => e.message);
        const quits = end === 'q' || end === 'ctrl+c';
        expect(result).toEqual(quits ? { code: 0, stdout: '', stderr: '' } : end);
        expect(stop).toHaveBeenCalledTimes(quits ? 1 : 0);
        expect(exit).not.toHaveBeenCalled();
        expect(watcher.open).toBe(0);
      }),
    );
  });
});

describe('viewGate', () => {
  it('lets view run only on Node 24 or later, for a kind it draws, in a terminal that can show it unless printing', async () => {
    const version = fc.tuple(fc.integer({ min: 18, max: 30 }), fc.nat(30), fc.nat(9)).map((v) => v.join('.'));
    const either = [true, false];
    const settings = [undefined, ...DIAGRAM_KINDS].flatMap((kind) =>
      [undefined, 'dumb', 'xterm-256color', ''].flatMap((term) =>
        either.flatMap((print) => either.flatMap((stdinTTY) => either.map((stdoutTTY) => ({ kind, term, print, stdinTTY, stdoutTTY })))),
      ),
    );
    await fc.assert(
      fc.property(version, (nodeVersion) => {
        for (const s of settings) {
          const terminal = s.stdinTTY && s.stdoutTTY && s.term !== 'dumb';
          const refused = viewGate({ nodeVersion, ...s });
          expect(refused === null, JSON.stringify(s)).toBe(parseInt(nodeVersion) >= 24 && !(s.kind && isLaneKind(s.kind)) && (s.print || terminal));
          if (refused) expect(refused).toEqual({ code: 2, stdout: '', stderr: expect.stringMatching(/^stackmap view .+\n$/) });
        }
      }),
    );
  });
});
