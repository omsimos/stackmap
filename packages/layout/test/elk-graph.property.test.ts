import { LARGE_DIAGRAM, type DiagramDraft, type DiagramKind } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isLarge, reversedEdges, stagePartitions } from '../src/graph';
import { elkDraft } from './elk-arbitrary';
import { edge, KINDS } from './lanes-arbitrary';

type Link = [from: string, to: string];
/** The links that lie on a cycle, by peeling off whatever has nothing before or after it. */
function cyclic(links: Link[]): Link[] {
  let rest = links;
  for (;;) {
    const [from, to] = [new Set(rest.map((l) => l[0])), new Set(rest.map((l) => l[1]))];
    const next = rest.filter(([a, b]) => to.has(a) && from.has(b));
    if (next.length === rest.length) return rest;
    rest = next;
  }
}
const linked = (d: DiagramDraft, reversed: (id: string) => boolean): Link[] => d.edges.filter((e) => e.from !== e.to).map((e) => (reversed(e.id) ? [e.to, e.from] : [e.from, e.to]));

const graph = fc
  .record({ nodes: fc.integer({ min: 1, max: 7 }), edges: fc.array(fc.record({ from: fc.nat(), to: fc.nat(), kind: fc.constantFrom(...KINDS) }), { maxLength: 14 }) })
  .map(({ nodes, edges }): DiagramDraft => ({
    kind: 'architecture',
    title: 't',
    nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}`, type: 'service', card: { title: `N${i}` } })),
    edges: edges.map((e, i) => edge(i, e, nodes)),
  }));

describe('the edges laid out against their arrow', () => {
  it('leave a graph without cycles', () =>
    fc.assert(
      fc.property(graph, (d) => {
        const reversed = reversedEdges(d);
        expect(cyclic(linked(d, (id) => reversed.has(id)))).toEqual([]);
      }),
      { numRuns: 3000 },
    ));

  it('are the replies and nothing else, unless those still close a cycle', () =>
    fc.assert(
      fc.property(graph, (d) => {
        const replies = new Set(d.edges.filter((e) => e.kind === 'return').map((e) => e.id));
        fc.pre(!cyclic(linked(d, (id) => replies.has(id))).length);
        expect(reversedEdges(d)).toEqual(replies);
      }),
      { numRuns: 3000 },
    ));

  it('never include a call out of an entry point', () =>
    fc.assert(
      fc.property(graph, (d) => {
        const replies = new Set(d.edges.filter((e) => e.kind === 'return').map((e) => e.id));
        const entered = new Set(linked(d, (id) => replies.has(id)).map(([, to]) => to));
        const reversed = reversedEdges(d);
        for (const e of d.edges) if (e.kind !== 'return' && e.from !== e.to && !entered.has(e.from)) expect(reversed.has(e.id), e.id).toBe(false);
      }),
      { numRuns: 3000 },
    ));
});

it('in a chain, the calls back up it are the ones laid out against their arrow, however the cards are listed', () =>
  fc.assert(
    fc.property(fc.integer({ min: 2, max: 8 }).chain((n) => fc.tuple(fc.shuffledSubarray([...Array(n).keys()], { minLength: n }), fc.array(fc.tuple(fc.integer({ min: 1, max: n - 1 }), fc.integer({ min: 1, max: n - 1 })), { maxLength: 5 }))), ([listed, back]) => {
      const calls = listed.slice(1).map((_, i) => ({ id: `on${i}`, from: `n${i}`, to: `n${i + 1}` }));
      const returns = back.flatMap(([a, b], i) => (a === b ? [] : [{ id: `back${i}`, from: `n${Math.max(a, b)}`, to: `n${Math.min(a, b)}` }]));
      const d: DiagramDraft = { kind: 'architecture', title: 't', nodes: listed.map((i) => ({ id: `n${i}`, type: 'service', card: { title: `N${i}` } })), edges: [...returns, ...calls] };
      expect(reversedEdges(d)).toEqual(new Set(returns.map((e) => e.id)));
    }),
    { numRuns: 1000 },
  ));

it('every ungrouped card has a stage: its own phase, or else one its callers have', () =>
  fc.assert(
    fc.property(elkDraft({ nodes: 9, edges: 12 }), (d) => {
      fc.pre(!!d.phases?.length);
      const stages = stagePartitions(d);
      const phaseOf = (id: string) => d.phases!.findIndex((p) => p.nodes?.includes(id));
      expect([...stages.keys()].sort()).toEqual(d.nodes.filter((n) => !n.group).map((n) => n.id).sort());
      for (const [id, stage] of stages) {
        if (phaseOf(id) >= 0) expect(stage).toBe(phaseOf(id));
        else expect([0, ...d.phases!.keys()]).toContain(stage);
      }
    }),
    { numRuns: 1000 },
  ));

it('a diagram is large by its cards or its edges, and only where ELK lays it out', () => {
  const kinds: DiagramKind[] = ['architecture', 'dataflow', 'sequence', 'workflow', 'lifecycle'];
  return fc.assert(
    fc.property(fc.constantFrom(...kinds), fc.integer({ min: 1, max: 2 * LARGE_DIAGRAM }), fc.integer({ min: 0, max: 6 * LARGE_DIAGRAM }), (kind, nodes, edges) => {
      const d: DiagramDraft = {
        kind,
        title: 't',
        nodes: Array.from({ length: nodes }, (_, i) => ({ id: `n${i}`, type: 'service', card: { title: 'N' } })),
        edges: Array.from({ length: edges }, (_, i) => ({ id: `e${i}`, from: 'n0', to: `n${i % nodes}` })),
      };
      expect(isLarge(d)).toBe((kind === 'architecture' || kind === 'dataflow') && (nodes > LARGE_DIAGRAM || edges > 3 * LARGE_DIAGRAM));
    }),
    { numRuns: 200 },
  );
});
