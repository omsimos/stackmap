import type { Point, Rect } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { boundsWithLabels, labelWidth, placeLabels, type LabelFrame } from '../src/labels';
import { EDGE_LABELS } from './lanes-arbitrary';
import { box, crosses, holds, overlaps, pill, runLength, runsOf, type Run } from './routes-geometry';

const at = (limit: number) => fc.integer({ min: 0, max: limit / 10 }).map((n) => n * 10);
const label = fc.option(fc.constantFrom(...EDGE_LABELS), { nil: undefined });
const card = fc.record({ x: at(900), y: at(600), width: fc.integer({ min: 40, max: 200 }), height: fc.integer({ min: 30, max: 120 }) });
const frame: fc.Arbitrary<LabelFrame> = fc.record({ rect: fc.record({ x: at(800), y: at(500), width: fc.integer({ min: 80, max: 500 }), height: fc.integer({ min: 80, max: 300 }) }), band: fc.constantFrom(28, 48), title: fc.integer({ min: 40, max: 400 }) });
/** An id may be the name of something every object has. */
const edgeId = (i: number) => (i === 0 ? 'constructor' : `e${i}`);
/** Edges on routes that turn at every corner, crossing the scene anywhere, over cards and frames too. */
const scene = fc
  .record({
    edges: fc.array(fc.record({ from: fc.nat(3), to: fc.nat(3), label, sideways: fc.boolean(), stops: fc.array(at(900), { minLength: 3, maxLength: 7 }) }), { minLength: 1, maxLength: 7 }),
    cards: fc.array(card, { maxLength: 5 }),
    frames: fc.array(frame, { maxLength: 2 }),
    keepMidpoints: fc.boolean(),
  })
  .map(({ edges, ...rest }) => {
    const routes: Record<string, Point[]> = {};
    edges.forEach((e, i) => {
      const turns = e.stops.slice(2).reduce<Point[]>((route, to, k) => [...route, e.sideways === (k % 2 === 0) ? { x: to, y: route.at(-1)!.y } : { x: route.at(-1)!.x, y: to }], [{ x: e.stops[0]!, y: e.stops[1]! }]);
      const route = turns.filter((p, k) => k === 0 || p.x !== turns[k - 1]!.x || p.y !== turns[k - 1]!.y);
      routes[edgeId(i)] = route.length > 1 ? route : [...route, { x: route[0]!.x + 100, y: route[0]!.y }];
    });
    return { edges: edges.map((e, i) => ({ id: edgeId(i), from: `n${e.from}`, to: `n${e.to}`, label: e.label })), routes, ...rest };
  });
type Scene = typeof scene extends fc.Arbitrary<infer S> ? S : never;
const place = (s: Scene) => placeLabels(s.edges, s.routes, s.cards, s.keepMidpoints, s.frames);

const awayFrom = (p: Point, route: Point[]) =>
  Math.min(
    ...runsOf(route).map(([a, b]) => {
      const [x, y] = [Math.max(Math.min(a.x, b.x), Math.min(p.x, Math.max(a.x, b.x))), Math.max(Math.min(a.y, b.y), Math.min(p.y, Math.max(a.y, b.y)))];
      return Math.hypot(p.x - x, p.y - y);
    }),
  );
const titleBox = ({ rect, band, title }: LabelFrame): Rect => ({ x: rect.x, y: rect.y, width: Math.min(rect.width, title ?? 0), height: band });
const border = ({ rect: r }: LabelFrame): Run[] => {
  const [a, b, c, d] = [{ x: r.x, y: r.y }, { x: r.x + r.width, y: r.y }, { x: r.x + r.width, y: r.y + r.height }, { x: r.x, y: r.y + r.height }];
  return [[a, b], [b, c], [c, d], [d, a]];
};

describe('edge labels', () => {
  it('are placed for every labelled edge, and for no other', () =>
    fc.assert(
      fc.property(scene, (s) => {
        expect(Object.keys(place(s).labels).sort()).toEqual(s.edges.filter((e) => e.label).map((e) => e.id).sort());
      }),
      { numRuns: 500 },
    ));

  it('never cover a card, a group title or each other while any spot is free of them', () =>
    fc.assert(
      fc.property(scene, (s) => {
        const { labels, forced } = place(s);
        fc.pre(forced === 0);
        const pills = s.edges.flatMap((e) => (e.label ? [pill(labels[e.id]!, e.label)] : []));
        pills.forEach((p, i) => {
          for (const r of [...s.cards, ...s.frames.map(titleBox), ...pills.slice(i + 1)]) expect(overlaps(p, r)).toBe(false);
        });
      }),
      { numRuns: 2000 },
    ));

  it('keep off the lines of other edges and frames, nearest their own edge, when none is reported unseated', () =>
    fc.assert(
      fc.property(scene, (s) => {
        const { labels, unseated } = place(s);
        fc.pre(unseated === 0);
        for (const e of s.edges) {
          if (!e.label) continue;
          const [p, r] = [labels[e.id]!, pill(labels[e.id]!, e.label)];
          for (const [other, route] of Object.entries(s.routes)) {
            if (other === e.id) continue;
            expect(runsOf(route).some((run) => crosses(run, r)), `${e.id} over ${other}`).toBe(false);
            expect(awayFrom(p, route), `${e.id} nearer ${other}`).toBeGreaterThanOrEqual(awayFrom(p, s.routes[e.id]!) - 0.01);
          }
          for (const f of s.frames) expect(border(f).some((run) => crosses(run, r)), `${e.id} over a frame`).toBe(false);
        }
      }),
      { numRuns: 500 },
    ));

  it('report the widest of those without a clear spot, and nothing when all have one', () =>
    fc.assert(
      fc.property(scene, (s) => {
        const { misfit, unseated, forced } = place(s);
        expect(forced).toBeLessThanOrEqual(unseated);
        expect(misfit === 0).toBe(unseated === 0);
        expect([0, ...s.edges.map((e) => labelWidth(e.label ?? ''))]).toContain(misfit);
      }),
      { numRuns: 500 },
    ));

  it('stay right of the left edge and below the top one, given a spot', () =>
    fc.assert(
      fc.property(scene, (s) => {
        const { labels, forced } = place({ ...s, keepMidpoints: false });
        fc.pre(forced === 0);
        for (const e of s.edges) if (e.label) expect(pill(labels[e.id]!, e.label), e.id).toMatchObject({ x: expect.toSatisfy((x: number) => x >= 0), y: expect.toSatisfy((y: number) => y >= 0) });
      }),
      { numRuns: 500 },
    ));

  it('widen the bounds to hold them with room to spare, and never shrink them', () =>
    fc.assert(
      fc.property(fc.record({ width: fc.integer({ min: 1, max: 1500 }), height: fc.integer({ min: 1, max: 1500 }) }), fc.array(fc.record({ text: label, x: fc.integer({ min: 132, max: 1500 }), y: fc.integer({ min: 10, max: 1500 }) }), { maxLength: 6 }), (size, spots) => {
        const edges = spots.map((s, i) => ({ id: `e${i}`, label: s.text }));
        const grown = boundsWithLabels(size, edges, Object.fromEntries(spots.map((s, i) => [`e${i}`, { x: s.x, y: s.y }])));
        expect(holds(box(grown), box(size))).toBe(true);
        for (const s of spots) {
          if (!s.text) continue;
          const r = pill(s, s.text);
          expect(holds(box(grown), { ...r, width: r.width + 16, height: r.height + 16 })).toBe(true);
        }
      }),
      { numRuns: 500 },
    ));
});

const FAR = 1000;
const STOPS = [0.2, 0.35, 0.5, 0.65, 0.8];
/** Edges that share a trunk out of one card, then branch to a card each; `reversed`, the same edges the other way. */
const fan = (branches: { min: number; max: number }) =>
  fc
    .record({ trunk: fc.integer({ min: 100, max: 640 }), texts: fc.array(fc.constantFrom(...EDGE_LABELS), { minLength: branches.min, maxLength: branches.max }), rowGap: fc.integer({ min: 50, max: 120 }) })
    .map(({ trunk, texts, rowGap }) => {
      const hubY = 500;
      const rows = texts.map((_, i) => hubY + (i - (texts.length - 1) / 2) * rowGap);
      return {
        trunk,
        texts,
        cards: rows.map((y): Rect => ({ x: FAR, y: y - 20, width: 200, height: 40 })),
        routes: rows.map((y): Point[] => (y === hubY ? [{ x: 0, y }, { x: FAR, y }] : [{ x: 0, y: hubY }, { x: trunk, y: hubY }, { x: trunk, y }, { x: FAR, y }])),
      };
    });

describe('labels of edges that share a trunk', () => {
  it('sit on a run of their own, however long the trunk', () =>
    fc.assert(
      fc.property(fan({ min: 2, max: 2 }), fc.boolean(), ({ trunk, texts, routes, cards }, intoHub) => {
        const edges = texts.map((text, i) => ({ id: `e${i}`, label: text, ...(intoHub ? { from: `n${i}`, to: 'hub' } : { from: 'hub', to: `n${i}` }) }));
        const { labels } = placeLabels(edges, Object.fromEntries(routes.map((r, i) => [`e${i}`, intoHub ? [...r].reverse() : r])), cards);
        for (const e of edges) expect(labels[e.id]!.x, e.id).toBeGreaterThan(trunk);
      }),
      { numRuns: 500 },
    ));

  it('sit as near the card they name as they fit, on a fan of three or more', () =>
    fc.assert(
      fc.property(fan({ min: 3, max: 6 }), fc.boolean(), ({ texts, routes, cards }, intoHub) => {
        const edges = texts.map((text, i) => ({ id: `e${i}`, label: text, ...(intoHub ? { from: `n${i}`, to: 'hub' } : { from: 'hub', to: `n${i}` }) }));
        const { labels } = placeLabels(edges, Object.fromEntries(routes.map((r, i) => [`e${i}`, intoHub ? [...r].reverse() : r])), cards);
        routes.forEach((route, i) => {
          const last = runsOf(route).at(-1)!;
          const [p, width] = [labels[`e${i}`]!, labelWidth(texts[i]!)];
          const nearest = Math.max(...STOPS.map((t) => last[0].x + t * runLength(last)).filter((x) => x + width / 2 <= FAR));
          expect(p.x, `e${i}`).toBeCloseTo(nearest, 1);
        });
      }),
      { numRuns: 500 },
    ));
});
