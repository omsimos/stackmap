import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { schemaId, sessions } from './draft.arbitrary';
import { explore, formatHash, INITIAL, isRouting, parseHash, SPEEDS, type ExploreAction, type ExploreState, type Known } from './state';

const knownOf = (d: DiagramDraft): Known => ({
  nodes: new Set(d.nodes.map((n) => n.id)),
  views: new Set((d.views ?? []).map((v) => v.id)),
  types: new Set(d.nodes.map((n) => n.type)),
});
const run = (actions: ExploreAction[]) => actions.reduce(explore, INITIAL);
/** What a link carries; trace, search, peek and a route still being picked stay on the page. */
const linked = (s: ExploreState) => ({
  view: s.view,
  selected: s.selected,
  route: s.mode.kind === 'route' ? s.mode : null,
  lens: new Set(s.hiddenTypes),
  playing: s.playing,
  speed: s.speed,
});

describe('links', () => {
  it('reopen the view, selection, lens, route and playback they were copied from', () =>
    fc.assert(
      fc.property(sessions, ({ draft, actions }) => {
        const s = run(actions);
        const back = parseHash(formatHash(s), knownOf(draft));
        expect(linked(back)).toEqual(linked(s));
        expect(formatHash(back)).toBe(formatHash(s));
      }),
      { numRuns: 500 },
    ));

  it('carry any id a diagram can have, and any text without the ~ that separates a route’s ends', () => {
    const id = fc.oneof(schemaId, fc.string({ unit: 'binary', minLength: 1, maxLength: 8 }).filter((s) => !s.includes('~')));
    return fc.assert(
      fc.property(fc.uniqueArray(id, { minLength: 3, maxLength: 3 }), ([a, b, view]) => {
        const known: Known = { nodes: new Set([a!, b!]), views: new Set([view!]), types: new Set() };
        const selected: ExploreState = { ...INITIAL, view: view!, selected: a! };
        const route: ExploreState = { ...INITIAL, mode: { kind: 'route', from: a!, to: b! } };
        expect(linked(parseHash(formatHash(selected), known))).toEqual(linked(selected));
        expect(linked(parseHash(formatHash(route), known))).toEqual(linked(route));
      }),
      { numRuns: 500 },
    );
  });

  it('never throw, never name what the diagram doesn’t have, and never select a card beside a route, whatever they say', () => {
    const known: Known = { nodes: new Set(['a', 'b']), views: new Set(['v']), types: new Set(['service', 'cache']) };
    const word = fc.oneof(fc.constantFrom('a', 'b', 'v', 'ghost', '~', 'service', 'service,queue,cache', '1', '2', '0.5', '9', '%', '%zz', '%ff'), fc.string({ unit: 'binary', maxLength: 6 }));
    const end = fc.constantFrom('a', 'b', 'ghost', '');
    const part = fc.oneof(
      fc.tuple(fc.constantFrom('node', 'view', 'lens', 'route', 'play', 'speed', 'x'), word).map(([k, v]) => `${k}=${v}`),
      fc.tuple(end, end).map(([from, to]) => `route=${from}~${to}`),
      end.map((id) => `node=${id}`),
    );
    const parts = fc.array(part, { maxLength: 6 }).map((list) => `#${list.join('&')}`);
    const hash = fc.oneof(fc.string({ unit: 'binary', maxLength: 30 }), { weight: 3, arbitrary: parts });
    return fc.assert(
      fc.property(hash, (h) => {
        const s = parseHash(h, known);
        expect(s.selected === null || known.nodes.has(s.selected)).toBe(true);
        expect(s.view === null || known.views.has(s.view)).toBe(true);
        expect([...s.hiddenTypes].every((t) => known.types.has(t))).toBe(true);
        expect(SPEEDS).toContain(s.speed);
        if (s.mode.kind === 'route') {
          expect(known.nodes.has(s.mode.from) && known.nodes.has(s.mode.to)).toBe(true);
          expect(s.mode.from).not.toBe(s.mode.to);
          expect(s.selected).toBeNull();
        } else expect(s.mode).toEqual({ kind: 'neighbours' });
      }),
      { numRuns: 1000 },
    );
  });
});

describe('the explorer', () => {
  it('plays and changes speed only from the playback controls', () =>
    fc.assert(
      fc.property(sessions, ({ actions }) => {
        const pressed = (type: ExploreAction['type']) => actions.filter((a) => a.type === type).length;
        const s = run(actions);
        expect(s.playing).toBe(pressed('togglePlay') % 2 === 1);
        expect(s.speed).toBe(SPEEDS[(SPEEDS.indexOf(1) + pressed('cycleSpeed')) % SPEEDS.length]);
      }),
    ));

  it('moves the camera only for a selection that asks for it, and never while a route is being picked', () =>
    fc.assert(
      fc.property(sessions, ({ actions }) => {
        actions.reduce((s, a) => {
          const next = explore(s, a);
          const picking = s.mode.kind === 'pickStart' || s.mode.kind === 'pickEnd';
          expect(next.reveal - s.reveal).toBe(a.type === 'select' && a.reveal && !picking ? 1 : 0);
          return next;
        }, INITIAL);
      }),
    ));

  it('is cleared by one Escape, which leaves the view, the lens and the flow as they were', () =>
    fc.assert(
      fc.property(sessions, ({ actions }) => {
        const s = run(actions);
        const out = explore(s, { type: 'clear' });
        expect(out).toMatchObject({ selected: null, query: null });
        expect(isRouting(out.mode)).toBe(false);
        expect(out).toMatchObject({ view: s.view, playing: s.playing, speed: s.speed, peek: s.peek, hiddenTypes: s.hiddenTypes });
        expect(explore(out, { type: 'clear' })).toEqual(out);
      }),
    ));

  it('hides a type by an odd number of ticks, and shows every type again at once', () =>
    fc.assert(
      fc.property(sessions, ({ actions }) => {
        const since = actions.slice(actions.map((a) => a.type).lastIndexOf('showAllTypes') + 1);
        const odd = new Set<string>();
        for (const a of since) if (a.type === 'toggleType' && !odd.delete(a.nodeType)) odd.add(a.nodeType);
        expect(run(actions).hiddenTypes).toEqual(odd);
      }),
    ));
});
