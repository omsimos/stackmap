import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { countByType } from '../src/diagram-stats';
import { assignColumns, backEdges, phaseViolations } from '../src/lane-columns';
import { NODE_TYPES, type DiagramDraft, type DiagramEdge } from '../src/types';
import { laneDraft } from './arbitraries';

const phaseIndex = (d: DiagramDraft) => new Map((d.phases ?? []).flatMap((p, i) => p.nodes!.map((n) => [n, i] as const)));
const flows = (e: DiagramEdge) => e.kind !== 'return' && e.from !== e.to;
const reaches = (edges: DiagramEdge[], start: string, goal: string) => {
  const seen = new Set([start]);
  for (const at of seen) for (const e of edges) if (e.from === at) seen.add(e.to);
  return seen.has(goal);
};

/** The phases that lead into `node`: its own, or for a node in no phase those of every step that feeds it. */
function feedingPhases(d: DiagramDraft, node: string): number[] {
  const phase = phaseIndex(d);
  const seen = new Set([node]);
  for (const at of seen) if (!phase.has(at)) for (const e of d.edges) if (flows(e) && e.to === at) seen.add(e.from);
  return [...seen].flatMap((n) => (phase.has(n) ? [phase.get(n)!] : []));
}

describe('phase violations', () => {
  it('are exactly the edges into a phase from a later one, straight or through steps in no phase', async () => {
    await fc.assert(
      fc.property(laneDraft, (d) => {
        const phase = phaseIndex(d);
        const expected = d.edges.filter((e) => flows(e) && phase.has(e.to) && feedingPhases(d, e.from).some((p) => p > phase.get(e.to)!));
        expect([...phaseViolations(d)].sort()).toEqual(expected.map((e) => [e.id, phase.get(e.to)!]).sort());
      }),
      { numRuns: 500 },
    );
  });

  it('do not depend on the order the edges are written in', async () => {
    await fc.assert(
      fc.property(
        laneDraft.chain((d) => fc.tuple(fc.constant(d), fc.shuffledSubarray(d.edges, { minLength: d.edges.length }))),
        ([d, edges]) => {
          expect([...phaseViolations({ ...d, edges })].sort()).toEqual([...phaseViolations(d)].sort());
        },
      ),
    );
  });
});

describe('back edges', () => {
  it('are every reply, self-loop and phase violation, and leave no loop behind', async () => {
    await fc.assert(
      fc.property(laneDraft, (d) => {
        const back = backEdges(d);
        for (const e of d.edges) if (!flows(e) || phaseViolations(d).has(e.id)) expect(back.has(e.id), e.id).toBe(true);
        const forward = d.edges.filter((e) => !back.has(e.id));
        for (const e of forward) expect(reaches(forward, e.to, e.from), `${e.id} closes a loop`).toBe(false);
      }),
      { numRuns: 500 },
    );
  });

  it('are otherwise only edges that close a loop', async () => {
    await fc.assert(
      fc.property(laneDraft, (d) => {
        const violations = phaseViolations(d);
        const candidates = d.edges.filter((e) => flows(e) && !violations.has(e.id));
        for (const e of candidates) if (backEdges(d).has(e.id)) expect(reaches(candidates, e.to, e.from), e.id).toBe(true);
      }),
      { numRuns: 500 },
    );
  });
});

describe('columns', () => {
  const columns = (d: DiagramDraft) => assignColumns(d, backEdges(d));

  it('run from 0 without a gap, one for every node', async () => {
    await fc.assert(
      fc.property(laneDraft, (d) => {
        const col = columns(d);
        expect([...col.keys()].sort()).toEqual(d.nodes.map((n) => n.id).sort());
        const used = [...new Set(col.values())].sort((a, b) => a - b);
        expect(used).toEqual(used.map((_, i) => i));
      }),
    );
  });

  it('never go back along a forward edge, and step right within a lane', async () => {
    await fc.assert(
      fc.property(laneDraft, (d) => {
        const [col, back] = [columns(d), backEdges(d)];
        const lane = new Map(d.nodes.map((n) => [n.id, n.lane]));
        for (const e of d.edges.filter((x) => !back.has(x.id)))
          expect(col.get(e.to)! - col.get(e.from)!, e.id).toBeGreaterThanOrEqual(lane.get(e.from) === lane.get(e.to) ? 1 : 0);
      }),
      { numRuns: 500 },
    );
  });

  it('put every step of a phase after every step of the phases before it', async () => {
    await fc.assert(
      fc.property(laneDraft, (d) => {
        const [col, phase] = [columns(d), phaseIndex(d)];
        for (const [a, p] of phase) for (const [b, q] of phase) if (p < q) expect(col.get(a)!, `${a} before ${b}`).toBeLessThan(col.get(b)!);
      }),
      { numRuns: 500 },
    );
  });
});

it('type counts add up to the nodes, in the types’ own order', async () => {
  await fc.assert(
    fc.property(fc.array(fc.constantFrom(...NODE_TYPES)), (types) => {
      const counts = countByType(types.map((type, i) => ({ id: `n${i}`, type, card: { title: 't' } })));
      expect(counts.reduce((sum, [, n]) => sum + n, 0)).toBe(types.length);
      expect(counts.map(([t]) => t)).toEqual(NODE_TYPES.filter((t) => types.includes(t)));
    }),
  );
});
