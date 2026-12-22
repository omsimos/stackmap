import { assignColumns, backEdges, cardSize, cardTextSlots, usesCompactCards, type CardData, type DiagramDraft } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LIMITS, validateDiagram } from '../src/index';
import { draftOf, places } from './arbitraries';

const found = (d: DiagramDraft, code: string) => validateDiagram(d).diagnostics.filter((x) => x.code === `semantics/${code}`);
const withEdges = (d: DiagramDraft, kind: 'return' | 'async', ids: string[]): DiagramDraft => ({ ...d, edges: d.edges.map((e) => (ids.includes(e.id) ? { ...e, kind } : e)) });

describe('what a card holds is what it shows', () => {
  const SHOWN = new Set(['title', 'subtitle', 'label', 'value', 'text', 'statsNote', 'tag']);
  const textsOf = (card: CardData) => places(card).filter(({ path }) => SHOWN.has(String(path.at(-1)))).map(({ path }) => `/${path.join('/')}`);

  it('a text no slot draws is reported, there or on the section it is in', async () => {
    await fc.assert(
      fc.property(draftOf(), (d) => {
        const { diagnostics } = validateDiagram(d);
        d.nodes.forEach((n, i) => {
          const drawn = new Set(cardTextSlots(n.card, usesCompactCards(d) ? 'compact' : 'full').map((s) => s.path));
          for (const path of textsOf(n.card).filter((p) => !drawn.has(p))) {
            const at = `/nodes/${i}/card${path}`;
            expect(diagnostics.some((x) => at === x.subject || at.startsWith(`${x.subject}/`)), at).toBe(true);
          }
        });
      }),
      { numRuns: 300 },
    );
  });

  it('a footer band without a word in it is reported, any other is not', async () => {
    await fc.assert(
      fc.property(draftOf(), (d) => {
        const blank = d.nodes.flatMap((n, i) => {
          if (usesCompactCards(d)) return [];
          const { footer, ...rest } = n.card;
          const band = cardSize(n.card).height > cardSize(rest).height;
          return band && !cardTextSlots(n.card).some((s) => s.path.startsWith('/footer/')) ? [`/nodes/${i}/card/footer`] : [];
        });
        expect(found(d, 'empty-footer').map((x) => x.subject)).toEqual(blank);
      }),
      { numRuns: 300 },
    );
  });

  it('a self-loop is never sent to a row its card cannot have', async () => {
    await fc.assert(
      fc.property(draftOf(), (d) => {
        for (const x of found(d, 'self-loop')) {
          const rows = d.nodes.find((n) => n.id === x.evidence.node)?.card.rows ?? [];
          const known = d.nodes.some((n) => n.id === x.evidence.node);
          expect(x.allowedFixes.some((f) => f.includes('card row')), x.subject).toBe(known && !usesCompactCards(d) && rows.length < LIMITS.rows);
        }
      }),
    );
  });
});

describe('data that flows in a circle', () => {
  const reach = (edges: DiagramDraft['edges'], start: string) => {
    const seen = new Set<string>();
    const next = [start];
    for (const at of next) for (const e of edges) if (e.from === at && !seen.has(e.to)) next.push((seen.add(e.to), e.to));
    return seen;
  };

  it('is reported once per loop, unless an async or return edge is what closes it', async () => {
    await fc.assert(
      fc.property(draftOf(['dataflow']), (d) => {
        const ids = new Set(d.nodes.map((n) => n.id));
        const flow = d.edges.filter((e) => e.kind !== 'async' && e.kind !== 'return' && e.from !== e.to && ids.has(e.from) && ids.has(e.to));
        const looped = [...ids].filter((n) => reach(flow, n).has(n));
        const reported = found(d, 'dataflow-cycle').flatMap((x) => x.evidence.nodes as string[]);
        expect([...reported].sort()).toEqual(looped.sort());
      }),
      { numRuns: 400 },
    );
  });
});

describe('phases', () => {
  const byNode = draftOf(['workflow', 'lifecycle', 'architecture', 'dataflow']).filter((d) => d.phases !== undefined);

  it('an edge back into an earlier phase stays reported until it is a return, and then no more', async () => {
    await fc.assert(
      fc.property(byNode, (d) => {
        const back = found(d, 'phase-order').map((x) => x.evidence.id as string);
        expect(found(withEdges(d, 'return', back), 'phase-order')).toEqual([]);
        for (const id of back) expect(found(withEdges(d, 'return', back.filter((x) => x !== id)), 'phase-order').length).toBeGreaterThan(0);
      }),
      { numRuns: 400 },
    );
  });

  it('only a step in no phase is told to join one', async () => {
    await fc.assert(
      fc.property(byNode, (d) => {
        const phased = new Set(d.phases!.flatMap((p) => p.nodes ?? []));
        for (const x of found(d, 'phase-order')) {
          const from = d.edges.find((e) => e.id === x.evidence.id)!.from;
          expect(x.allowedFixes.includes(`put "${from}" in a phase`)).toBe(!phased.has(from));
        }
      }),
      { numRuns: 400 },
    );
  });

  it('a time band names every message it covers but does not list', async () => {
    await fc.assert(
      fc.property(draftOf(['sequence']), (d) => {
        const row = new Map(d.edges.map((e, i) => [e.id, i]));
        const gaps = (d.phases ?? []).flatMap((p, i) => {
          const listed = d.edges.map((e) => (p.edges ?? []).includes(e.id));
          const unlisted = d.edges.filter((_e, r) => !listed[r] && listed.slice(0, r).includes(true) && listed.slice(r).includes(true));
          return unlisted.length ? [{ subject: `/phases/${i}/edges`, evidence: { id: p.id, unlisted: unlisted.map((e) => e.id) } }] : [];
        });
        expect(row.size).toBe(d.edges.length);
        expect(found(d, 'phase-gap').map(({ subject, evidence }) => ({ subject, evidence }))).toEqual(gaps);
      }),
      { numRuns: 400 },
    );
  });
});

it('a reply is reported unless it can be paired with a call of its own from the other end', async () => {
  await fc.assert(
    fc.property(draftOf(['sequence']), (d) => {
      const answered = new Set<number>();
      const lone = d.edges.flatMap((reply, i) => {
        if (reply.kind !== 'return' || reply.from === reply.to) return [];
        const call = d.edges.findIndex((e, j) => j < i && !answered.has(j) && (e.kind ?? 'sync') === 'sync' && e.from === reply.to && e.to === reply.from);
        if (call < 0) return [`/edges/${i}`];
        answered.add(call);
        return [];
      });
      expect(found(d, 'unmatched-return').map((x) => x.subject)).toEqual(lone);
    }),
    { numRuns: 400 },
  );
});

describe('a lane group', () => {
  const uniqueIds = draftOf(['workflow', 'lifecycle']).filter((d) => d.groups !== undefined && new Set(d.nodes.map((n) => n.id)).size === d.nodes.length);

  /** Steps of the group's lane in no column left of its first member or right of its last, but not of the group. */
  const strangers = (d: DiagramDraft, group: string) => {
    const col = assignColumns(d, backEdges(d));
    const members = d.nodes.filter((n) => n.group === group && n.lane !== undefined);
    if (members.length < 2 || new Set(members.map((n) => n.lane)).size > 1) return [];
    const isMember = (id: string) => members.some((m) => m.id === id);
    const between = (at: number) => members.some((m) => col.get(m.id)! <= at) && members.some((m) => col.get(m.id)! >= at);
    return d.nodes.filter((n) => n.lane === members[0]!.lane && !isMember(n.id) && between(col.get(n.id)!)).map((n) => n.id);
  };

  it('is reported exactly when its frame would take in another step, by name', async () => {
    await fc.assert(
      fc.property(uniqueIds, (d) => {
        const expected = d.groups!.flatMap((g, i) => {
          const inside = strangers(d, g.id);
          return inside.length ? [{ at: `/groups/${i}`, inside }] : [];
        });
        expect(found(d, 'group-not-contiguous').map((x) => ({ at: x.subject, inside: x.evidence.inside }))).toEqual(expected);
      }),
      { numRuns: 400 },
    );
  });
});
