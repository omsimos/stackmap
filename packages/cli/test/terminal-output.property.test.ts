import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { run } from '../src/run';
import { text } from './arbitraries';
import { CONTROL } from './view/hostile';

vi.mock('../src/open', () => ({ openInBrowser: async (file: string) => `failed (spawn ${file})` }));
// The build puts the viewer beside the bundle; the sources have none.
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  const { EMPTY_DATA_BLOCK } = await import('../src/embed');
  const template = `<head><title>stackmap</title></head>${EMPTY_DATA_BLOCK}`;
  return { ...fs, readFileSync: (path: string | URL, encoding: 'utf8') => (String(path).endsWith('/viewer.html') ? template : fs.readFileSync(path, encoding)) };
});

let root: string;
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'stackmap-output-'));
});
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

let written = '';
beforeEach(() => {
  for (const stream of ['stdout', 'stderr'] as const) vi.spyOn(process[stream], 'write').mockImplementation((chunk) => ((written += String(chunk)), true));
  const once = process.once.bind(process);
  vi.spyOn(process, 'once').mockImplementation((event, listener) => {
    if (event !== 'SIGINT') return once(event, listener);
    listener();
    return process;
  });
});

const FORGED = 'FORGED';
const hostile = fc.oneof(text({ controls: true }), text({ controls: true }).map((s) => `${s}\n${FORGED}`));
const valid: DiagramDraft = { kind: 'architecture', title: 'T', nodes: [{ id: 'a', type: 'service', card: { title: 'A' } }], edges: [] };
const [node] = valid.nodes;
const PLACES: Record<string, (words: string) => unknown> = {
  title: (words) => ({ ...valid, title: words }),
  brand: (words) => ({ ...valid, nodes: [{ ...node, card: { title: 'A', brand: words } }] }),
  id: (words) => ({ ...valid, nodes: [{ ...node, id: words }] }),
  type: (words) => ({ ...valid, nodes: [{ ...node, type: words }] }),
  'edge end': (words) => ({ ...valid, edges: [{ id: 'e', from: 'a', to: words }] }),
  'unknown key': (words) => ({ ...valid, [words]: 1 }),
  'unknown key of a card': (words) => ({ ...valid, nodes: [{ ...node, card: { title: 'A', [words]: 1 } }] }),
  'broken JSON': (words) => `{"title": ${words}`,
};
const COMMANDS: Record<string, (file: string) => string[]> = {
  validate: (file) => ['validate', file],
  'validate as JSON': (file) => ['validate', file, '--json'],
  deliver: (file) => ['deliver', file, '--open'],
  serve: (file) => ['serve', file, '--port=0'],
  view: (file) => ['view', file, '--print'],
  'no command': (file) => [file],
  'an unknown option': (file) => ['validate', `--${file}`],
};

it('writes no control character of a diagram or its path to the terminal, nor a line made of either', async () => {
  let n = 0;
  await fc.assert(
    fc.asyncProperty(fc.constantFrom(...Object.keys(COMMANDS)), fc.constantFrom(...Object.keys(PLACES)), hostile, hostile, fc.boolean(), async (command, place, words, name, missing) => {
      const file = join(root, `${n++}${name.replaceAll(/[\0/]/g, '')}.json`);
      const content = PLACES[place]!(words);
      if (!missing) writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
      written = '';
      const { stdout, stderr } = await run(COMMANDS[command]!(file), '1.2.3');
      const lines = `${written}${stdout}${stderr}`.split('\n');
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) {
        expect(line).not.toMatch(CONTROL);
        expect(line.trimStart().startsWith(FORGED)).toBe(false);
      }
    }),
    { numRuns: 400 },
  );
});
