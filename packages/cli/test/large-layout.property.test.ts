import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, expect, it, vi } from 'vitest';
import { DIAGRAM_KINDS, isLaneKind, type DiagramDraft } from '@stackmap/core';
import { deliverCommand } from '../src/commands';
import { EMPTY_DATA_BLOCK } from '../src/embed';
import { serve } from '../src/serve';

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
    const times = kind === 'waterfall' ? { start: 0, duration: 1 } : {};
    const most = kind === 'waterfall' ? nodes - 1 : edges;
    const type = kind === 'lifecycle' ? 'active' : kind === 'database' ? 'table' : 'service';
    return {
      kind,
      title: 'Large',
      ...(isLaneKind(kind) ? { lanes: [{ id: 'l', label: 'L' }] } : {}),
      nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}`, type, ...lane, ...times, card: { title: `n${i}` } })),
      edges: Array.from({ length: Math.min(edges, most) }, (_, i) => ({ id: `e${i}`, from: `n${i % nodes}`, to: `n${(i + 1 + Math.floor(i / nodes)) % nodes}` })),
    };
  });

it('deliver and serve announce a large graph once, before laying it out, and never a lane, sequence or waterfall diagram', async () => {
  await fc.assert(
    fc.asyncProperty(sized, async (draft) => {
      writeFileSync(FILE, JSON.stringify(draft));
      const large = !isLaneKind(draft.kind) && draft.kind !== 'sequence' && draft.kind !== 'waterfall' && (draft.nodes.length > NODES || draft.edges.length > EDGES);
      const notice = `laying out ${draft.nodes.length} nodes and ${draft.edges.length} connections; a diagram this size can take a while`;
      const lines: string[] = [];
      let before: string[] = [];
      layouts.onStart = () => (before = lines.filter((l) => l.startsWith('laying out')));
      const progress = (line: string) => lines.push(line);
      const commands: Record<string, () => Promise<unknown>> = {
        deliver: () => deliverCommand(FILE, { template: TEMPLATE, progress }),
        serve: async () => (await serve(FILE, { template: TEMPLATE, port: 0, log: progress })).close(),
      };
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
