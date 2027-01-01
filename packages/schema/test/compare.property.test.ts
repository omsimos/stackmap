import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { cardVariant, compareDiagrams, DIAGRAM_KINDS, relationOf } from '@stackmap/core';
import { clone } from './arbitraries';
import { errors, sound } from './sound';

describe.each(DIAGRAM_KINDS)('comparing two %s diagrams', (kind) => {
  const pair = fc.tuple(sound(kind), sound(kind));

  it('makes a diagram as valid as the two', async () => {
    await fc.assert(
      fc.property(pair, ([before, after]) => {
        const { draft } = compareDiagrams(before, after);
        // What was written for the other density may be cut short: it is gone, so nobody can shorten it.
        const cutShort = (x: { code: string }) => x.code === 'card-fit/overflow' && cardVariant(before) !== cardVariant(after);
        expect(errors(draft).filter((x) => !cutShort(x))).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('accounts for every node and edge of both', async () => {
    await fc.assert(
      fc.property(pair, ([before, after]) => {
        const { draft, changes } = compareDiagrams(before, after);
        const of = (record: Record<string, { status: string }>, status: string) => Object.values(record).filter((c) => c.status === status).length;
        for (const list of ['nodes', 'edges'] as const) {
          expect(draft[list].length - of(changes[list], 'removed')).toBe(after[list].length);
          const gone = before[list].length - (draft[list].length - of(changes[list], 'added'));
          // A span that something else starts now says so; the edge it lost is not drawn.
          const moved = Object.values(changes.nodes).filter((c) => c.fields?.some((f) => f.field === 'Started by' && f.before)).length;
          if (list === 'nodes' || after.kind !== 'waterfall') expect(gone).toBe(0);
          else expect(gone).toBeLessThanOrEqual(moved);
          expect(new Set(draft[list].map((x) => x.id)).size).toBe(draft[list].length);
          expect(draft[list].filter((x) => changes[list][x.id]?.status !== 'removed').map((x) => x.id)).toEqual(after[list].map((x) => x.id));
        }
      }),
      { numRuns: 200 },
    );
  });

  it('tells every relation as its own version does', async () => {
    await fc.assert(
      fc.property(pair, ([before, after]) => {
        const { draft, changes } = compareDiagrams(before, after);
        const ofLater = new Map(after.edges.map((e) => [e.id, e]));
        for (const e of draft.edges) if (changes.edges[e.id]?.status !== 'removed') expect(relationOf(draft, e, changes.relations)).toEqual(relationOf(after, ofLater.get(e.id)!));
      }),
      { numRuns: 100 },
    );
  });

  it('finds nothing between a diagram and itself', async () => {
    await fc.assert(
      fc.property(sound(kind), (d) => {
        const { draft, changes } = compareDiagrams(clone(d), d);
        expect(draft).toEqual(d);
        expect(changes).toEqual({ nodes: {}, edges: {}, diagram: [], ...(d.source ? { source: d.source } : {}) });
      }),
      { numRuns: 100 },
    );
  });
});
