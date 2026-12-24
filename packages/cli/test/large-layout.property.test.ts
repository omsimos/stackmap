import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, expect, it, vi } from 'vitest';
import { DIAGRAM_KINDS, isLaneKind, type DiagramDraft } from '@stackmap/core';
import { deliverCommand } from '../src/commands';
import { EMPTY_DATA_BLOCK } from '../src/embed';
import { serve } from '../src/serve';
import { node24 } from './view/node24';

const layouts = vi.hoisted(() => ({ started: 0, onStart: () => {} }));
vi.mock('@stackmap/layout', async (original) => {
  const start = <T>(layout: T) => {
    layouts.started++;
    layouts.onStart();
    return Promise.resolve(layout);
  };
  return {
    ...(await original<typeof import('@stackmap/layout')>()),
    layoutDiagram: (draft: DiagramDraft) => start({ draft, nodes: {}, groups: {}, edges: {}, bounds: { width: 0, height: 0 } }),
    layoutCells: (draft: DiagramDraft) => start({ draft, width: 1, height: 1, nodes: {}, groups: {}, edges: {}, labels: {}, stages: {} }),
  };
});

const TEMPLATE = `<head><title>stackmap</title></head>${EMPTY_DATA_BLOCK}`;
const FILE = join(mkdtempSync(join(tmpdir(), 'stackmap-large-')), 'd.json');
afterAll(() => rmSync(dirname(FILE), { recursive: true, force: true }));
const [NODES, EDGES] = [60, 180];

const sized = fc
  .record({ kind: fc.constantFrom(...DIAGRAM_KINDS), nodes: fc.constantFrom(20, NODES - 1, NODES, NODES + 1, 90), edges: fc.constantFrom(0, EDGES - 1, EDGES, EDGES + 1) })
  .map(({ kind, nodes, edges }): DiagramDraft => {
    const lane = isLaneKind(kind) ? { lane: 'l' } : {};
    return {
      kind,
      title: 'Large',
      ...(isLaneKind(kind) ? { lanes: [{ id: 'l', label: 'L' }] } : {}),
      nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}`, type: kind === 'lifecycle' ? 'active' : 'service', ...lane, card: { title: `n${i}` } })),
      edges: Array.from({ length: edges }, (_, i) => ({ id: `e${i}`, from: `n${i % nodes}`, to: `n${(i + 1 + Math.floor(i / nodes)) % nodes}` })),
    };
  });

it('deliver, serve and view announce a large graph once, before laying it out, and never a lane or sequence diagram', async () => {
  await fc.assert(
    fc.asyncProperty(sized, async (draft) => {
      writeFileSync(FILE, JSON.stringify(draft));
      const large = !isLaneKind(draft.kind) && draft.kind !== 'sequence' && (draft.nodes.length > NODES || draft.edges.length > EDGES);
      const notice = `laying out ${draft.nodes.length} nodes and ${draft.edges.length} connections; a diagram this size can take a while`;
      const lines: string[] = [];
      let before: string[] = [];
      layouts.onStart = () => (before = lines.filter((l) => l.startsWith('laying out')));
      const progress = (line: string) => lines.push(line);
      const commands: Record<string, () => Promise<unknown>> = {
        deliver: () => deliverCommand(FILE, { template: TEMPLATE, progress }),
        serve: async () => (await serve(FILE, { template: TEMPLATE, port: 0, log: progress })).close(),
      };
      if (node24 && !isLaneKind(draft.kind)) {
        const { viewCommand } = await import('../src/view/index');
        const options = { theme: 'dark' as const, stdin: process.stdin, stdout: process.stdout, env: {}, progress, watch: false };
        const runner = () => ({ redraw: () => {}, stop: () => {}, done: async () => 0 });
        commands['view --print'] = () => viewCommand(FILE, draft, { ...options, print: true });
        commands.view = () => viewCommand(FILE, draft, { ...options, print: false, runner });
      }
      for (const [name, command] of Object.entries(commands)) {
        lines.length = 0;
        before = [];
        const started = layouts.started;
        await command();
        expect(layouts.started, name).toBe(started + 1);
        expect(before, name).toEqual(large ? [notice] : []);
        expect(lines.filter((l) => l.startsWith('laying out')), name).toEqual(before);
      }
    }),
    { numRuns: 60 },
  );
});
