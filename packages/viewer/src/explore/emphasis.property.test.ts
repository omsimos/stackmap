import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { drafts, sessions } from './draft.arbitrary';
import { emphasis, searchMatches } from './emphasis';
import { buildGraph, reachable, routeBetween } from './graph';
import { explore, INITIAL, type ExploreAction } from './state';

const graphOf = (d: DiagramDraft) => buildGraph(d.nodes.map((n) => n.id), d.edges, { timed: d.kind === 'sequence' });
const shown = ({ draft, actions }: { draft: DiagramDraft; actions: ExploreAction[] }) => {
  const s = actions.reduce(explore, INITIAL);
  const graph = graphOf(draft);
  return { draft, s, graph, em: emphasis(draft, graph, s) };
};

describe('emphasis', () => {
  it('keeps the selection and a route’s ends in focus, whatever else is filtered', () =>
    fc.assert(
      fc.property(sessions, (session) => {
        const { s, em } = shown(session);
        if (s.peek) return;
        const ends = s.mode.kind === 'route' ? [s.mode.from, s.mode.to] : s.mode.kind === 'pickEnd' ? [s.mode.from] : [];
        const focused = [...em.nodes].filter(([, e]) => e === 'focus').map(([id]) => id);
        expect(new Set(focused)).toEqual(new Set([...ends, ...(s.selected ? [s.selected] : [])]));
      }),
      { numRuns: 500 },
    ));

  it('dims a card exactly when the view, the lens, the search or what is shown leaves it out', () =>
    fc.assert(
      fc.property(sessions, (session) => {
        const { draft, s, graph, em } = shown(session);
        if (s.peek) return;
        const near = (id: string) => id === s.selected || draft.edges.some((e) => (e.from === s.selected && e.to === id) || (e.to === s.selected && e.from === id));
        const { mode } = s;
        const lit = (id: string) => {
          if (mode.kind === 'route') return routeBetween(graph, mode.from, mode.to)?.nodes.has(id) ?? false;
          if (!s.selected) return true;
          return mode.kind === 'trace' ? reachable(graph, s.selected).nodes.has(id) : near(id);
        };
        for (const n of draft.nodes) {
          if (em.nodes.get(n.id) === 'focus') continue;
          const inView = !s.view || draft.views!.find((v) => v.id === s.view)!.nodes.includes(n.id);
          const found = !s.query?.trim() || searchMatches(draft, s.query).includes(n);
          expect(em.nodes.get(n.id)).toBe(inView && found && !s.hiddenTypes.has(n.type) && lit(n.id) ? 'normal' : 'dim');
        }
      }),
      { numRuns: 500 },
    ));

  it('tints a connection by its source, never dims a tinted one, and dims every other that touches a dimmed card', () =>
    fc.assert(
      fc.property(sessions, (session) => {
        const { draft, em } = shown(session);
        for (const e of draft.edges) {
          const { dim, tint } = em.edges.get(e.id)!;
          const touchesDim = em.nodes.get(e.from) === 'dim' || em.nodes.get(e.to) === 'dim';
          if (tint) expect({ dim, tint }).toEqual({ dim: false, tint: draft.nodes.find((n) => n.id === e.from)!.type });
          else if (touchesDim) expect(dim).toBe(true);
        }
      }),
      { numRuns: 500 },
    ));

  it('is active exactly when something is dimmed, focused or tinted', () =>
    fc.assert(
      fc.property(sessions, (session) => {
        const { s, em } = shown(session);
        const plain = [...em.nodes.values()].every((n) => n === 'normal') && [...em.edges.values()].every((e) => !e.dim && !e.tint);
        if (!s.peek) expect(em.active).toBe(!plain);
      }),
      { numRuns: 500 },
    ));
});

describe('search', () => {
  it('finds a card by any part of its id or its title, title prefixes first, then in document order', () =>
    fc.assert(
      fc.property(drafts, fc.nat(), fc.nat(), fc.nat(), fc.boolean(), (draft, card, from, length, byTitle) => {
        const node = draft.nodes[card % draft.nodes.length]!;
        const text = byTitle ? node.card.title : node.id;
        const start = from % text.length;
        const query = text.slice(start, start + 1 + (length % text.length));
        fc.pre(!!query.trim());
        const found = searchMatches(draft, query);
        expect(found).toContain(node);
        const rank = (n: (typeof found)[number]) => [n.card.title.toLowerCase().startsWith(query.trim().toLowerCase()) ? 0 : 1, draft.nodes.indexOf(n)] as const;
        expect(found).toEqual([...found].sort((a, b) => rank(a)[0] - rank(b)[0] || rank(a)[1] - rank(b)[1]));
      }),
      { numRuns: 500 },
    ));

  it('finds a title by any run of its characters, in any script and in lower case too', () => {
    // A capital sigma has two lower-case forms: ς where a word ends, σ elsewhere.
    const character = fc.oneof(fc.constantFrom('Σ', 'σ', 'Α', ' '), fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }));
    const title = fc.array(character, { minLength: 1, maxLength: 8 });
    return fc.assert(
      fc.property(drafts, title, fc.nat(), fc.nat(), fc.boolean(), (draft, characters, from, length, lower) => {
        const start = from % characters.length;
        const typed = characters.slice(start, start + 1 + (length % characters.length)).join('');
        fc.pre(!!typed.trim());
        const node = { ...draft.nodes[0]!, card: { title: characters.join('') } };
        expect(searchMatches({ ...draft, nodes: [node] }, lower ? typed.toLowerCase() : typed)).toEqual([node]);
      }),
      { numRuns: 500 },
    );
  });
});
