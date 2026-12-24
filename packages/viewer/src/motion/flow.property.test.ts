import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Point } from '@stackmap/core';
import { int, orthogonalRoute } from '../canvas/diagram.arbitrary';
import { EDGE_RADIUS } from '../canvas/scene';
import { buildGraph } from '../explore/graph';
import { FLOW, glowAt, hopFlow, hopRanks, lengthOf, pointAt, pulseFrame, ringAt, roundedPolyline, sliceAt, travelFor, waveFlow, type Flow, type FlowEdge } from './flow';

const EPS = 1e-6;
const gap = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const offLine = (p: Point, line: Point[]) =>
  Math.min(
    ...line.slice(1).map((b, i) => {
      const a = line[i]!;
      const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2)) : 0;
      return gap(p, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }),
  );
/** Evenly spread: `fc.double` spreads over representable floats, so nearly every draw from 0 to 1 is close to 0. */
const fraction = fc.integer({ min: 0, max: 100_000 }).map((n) => n / 100_000);

const stub: Point[] = [{ x: 0, y: 0 }];
const edges = (n: number, maxLength = 12, minLength = 0): fc.Arbitrary<FlowEdge[]> =>
  fc
    .array(fc.record({ from: int(0, n - 1), to: int(0, n - 1), kind: fc.constantFrom('sync' as const, 'async' as const, 'return' as const), path: fc.oneof({ weight: 8, arbitrary: orthogonalRoute }, { weight: 1, arbitrary: fc.constant(stub) }) }), { minLength, maxLength })
    .map((list) => list.map((e, i) => ({ id: `e${i}`, from: `n${e.from}`, to: `n${e.to}`, kind: e.kind, tint: 'service', path: e.path, glow: null })));

const NODES = 12;
const nodeIds = Array.from({ length: NODES }, (_, i) => `n${i}`);
/** Enough hops, one after another, to run past any span. */
const longChain = edges(NODES, 24, NODES).map((list) => list.map((e, i) => ({ ...e, from: `n${i % NODES}`, to: `n${(i + 1) % NODES}` })));
const focused = fc.oneof(edges(5), longChain);

const wave = edges(5).chain((list) => fc.array(int(-500, 3000), { minLength: list.length, maxLength: list.length }).map((at) => waveFlow(list.map((e, i) => ({ ...e, at: at[i]! })))));
const hops = fc.tuple(edges(5), fc.boolean(), int(0, 4)).map(([list, serial, start]) => {
  const graph = buildGraph(['n0', 'n1', 'n2', 'n3', 'n4'], list, { timed: serial });
  return hopFlow(list, hopRanks(graph, new Set(list.map((e) => e.id)), { fallback: `n${start}` }), { serial });
});
const anyFlow: fc.Arbitrary<Flow> = fc.oneof(wave, hops);

describe('along a line', () => {
  it('a point the given distance along a route is on the route, and that far from its start', () =>
    fc.assert(
      fc.property(orthogonalRoute, fraction, (route, f) => {
        const length = lengthOf(route);
        const p = pointAt(route, f * length);
        expect(offLine(p, route)).toBeLessThan(EPS);
        expect(lengthOf(sliceAt(route, 0, f * length))).toBeCloseTo(f * length, 6);
        expect(gap(pointAt(route, -10), route[0]!)).toBe(0);
        expect(gap(pointAt(route, length + 10), route.at(-1)!)).toBeLessThan(EPS);
      }),
    ));

  it('a stretch of a route is as long as asked and never leaves it, bends included', () =>
    fc.assert(
      fc.property(orthogonalRoute, fraction, fraction, (route, a, b) => {
        const length = lengthOf(route);
        const [from, to] = [Math.min(a, b) * length, Math.max(a, b) * length];
        const slice = sliceAt(route, from, to);
        expect(lengthOf(slice)).toBeCloseTo(to - from, 6);
        for (const p of slice) expect(offLine(p, route)).toBeLessThan(EPS);
      }),
    ));

  it('the path a pulse follows is the drawn one: same ends, corners cut by no more than the radius', () =>
    fc.assert(
      fc.property(orthogonalRoute, int(0, 30), (route, radius) => {
        const rounded = roundedPolyline(route, radius);
        expect(rounded[0]).toEqual(route[0]);
        expect(rounded.at(-1)).toEqual(route.at(-1));
        for (const p of rounded) expect(offLine(p, route)).toBeLessThanOrEqual(radius / 2 + EPS);
        for (const corner of route.slice(1, -1)) expect(offLine(corner, rounded)).toBeLessThanOrEqual(radius / 2 + EPS);
        expect(lengthOf(rounded)).toBeLessThanOrEqual(lengthOf(route) + EPS);
      }),
    ));
});

describe('a flow', () => {
  it('every pulse sets off after the loop starts and has landed, its glow gone, before the loop repeats', () =>
    fc.assert(
      fc.property(anyFlow, (flow) => {
        for (const p of flow.pulses) {
          expect(p.delay).toBeGreaterThanOrEqual(0);
          expect(p.travel).toBeGreaterThan(0);
          expect(p.delay + p.travel + Math.max(FLOW.glow, FLOW.drain)).toBeLessThan(flow.period);
        }
        expect(flow.period).toBeGreaterThan(0);
      }),
    ));

  it('a pulse is never off its path, its trail is behind its head, and every fade runs from 0 to 1', () =>
    fc.assert(
      fc.property(anyFlow, fc.integer({ min: -200_000, max: 2_000_000 }).map((n) => n / 10), (flow, ms) => {
        for (const p of flow.pulses) {
          const f = pulseFrame(flow, p, ms);
          if (!f) continue;
          if (f.head !== null) {
            expect(f.head).toBeGreaterThanOrEqual(0);
            expect(f.head).toBeLessThanOrEqual(p.length + EPS);
            expect(offLine(pointAt(p.path, f.head), p.path)).toBeLessThan(EPS);
          }
          if (f.trail) {
            const [from, to] = f.trail;
            expect(from).toBeGreaterThanOrEqual(-EPS);
            expect(from).toBeLessThanOrEqual(to);
            expect(to).toBeCloseTo(f.head ?? p.length, 6);
            expect(to - from).toBeLessThanOrEqual(FLOW.tail + EPS);
          }
          for (const k of [f.depart, f.land]) if (k !== null) expect(k >= 0 && k <= 1).toBe(true);
          expect(f.head !== null && f.land !== null).toBe(false);
        }
      }),
    ));

  it('a playing pulse glides: a frame later its head has moved no further than its speed allows, and only forwards', () =>
    fc.assert(
      fc.property(anyFlow, fraction, fraction, (flow, start, step) => {
        for (const p of flow.pulses) {
          const t0 = p.delay + start * p.travel;
          const t1 = Math.min(p.delay + p.travel, t0 + step * 32);
          const [a, b] = [pulseFrame(flow, p, t0)?.head, pulseFrame(flow, p, t1)?.head];
          if (a == null || b == null) continue;
          expect(b).toBeGreaterThanOrEqual(a - EPS);
          expect(b - a).toBeLessThanOrEqual((2 * p.length * (t1 - t0)) / p.travel + EPS);
        }
      }),
    ));

  it('every loop is the same as the first', () =>
    fc.assert(
      fc.property(anyFlow, int(0, 30_000), int(1, 5), (flow, ms, loops) => {
        for (const p of flow.pulses) {
          // Rounding in the loop's sum can fall either side of the instant a pulse appears or goes.
          if (!pulseFrame(flow, p, ms - 1e-6) !== !pulseFrame(flow, p, ms + 1e-6)) continue;
          const [a, b] = [pulseFrame(flow, p, ms), pulseFrame(flow, p, ms + loops * flow.period)];
          expect(!!a).toBe(!!b);
          if (a?.head != null && b?.head != null) expect(b.head).toBeCloseTo(a.head, 3);
        }
      }),
    ));

  it('longer edges never travel faster, within the clamp', () =>
    fc.assert(
      fc.property(int(0, 5000), int(0, 5000), (a, b) => {
        const [short, long] = [Math.min(a, b), Math.max(a, b)];
        expect(travelFor(short)).toBeLessThanOrEqual(travelFor(long));
        expect(travelFor(short)).toBeGreaterThanOrEqual(FLOW.travel.min);
        expect(travelFor(long)).toBeLessThanOrEqual(FLOW.travel.max);
      }),
    ));

  it('a wave finishes setting off within its span, in reading order', () =>
    fc.assert(
      fc.property(edges(5), fc.array(int(-500, 3000), { minLength: 12, maxLength: 12 }), (list, at) => {
        const position = new Map(list.map((e, i) => [e.id, at[i]!]));
        const { pulses } = waveFlow(list.map((e) => ({ ...e, at: position.get(e.id)! })));
        expect(pulses.map((p) => p.id)).toEqual(list.filter((e) => e.path.length > 1).map((e) => e.id));
        for (const p of pulses) {
          expect(p.delay).toBeLessThanOrEqual(FLOW.wave);
          for (const q of pulses) if (position.get(p.id)! < position.get(q.id)!) expect(p.delay).toBeLessThan(q.delay);
        }
      }),
    ));
});

describe('a focused flow', () => {
  it('fits its span, and a sequence plays one message at a time in the order written', () =>
    fc.assert(
      fc.property(focused, (list) => {
        const graph = buildGraph(nodeIds, list, { timed: true });
        const { pulses, period } = hopFlow(list, hopRanks(graph, new Set(list.map((e) => e.id)), { fallback: 'n0' }), { serial: true });
        expect(period).toBeLessThanOrEqual(FLOW.span * 2 + FLOW.rest + EPS);
        expect(pulses.map((p) => p.id)).toEqual(list.filter((e) => e.path.length > 1).map((e) => e.id));
        pulses.slice(1).forEach((p, i) => expect(p.delay).toBeCloseTo(pulses[i]!.delay + pulses[i]!.travel, 6));
      }),
    ));

  it('a card fires on only once a pulse has reached it, unless the flow starts there', () =>
    fc.assert(
      fc.property(focused, int(0, 4), (list, start) => {
        const drawn = list.filter((e) => e.path.length > 1);
        const graph = buildGraph(nodeIds, drawn);
        const { pulses, period } = hopFlow(drawn, hopRanks(graph, new Set(drawn.map((e) => e.id)), { start: `n${start}`, fallback: `n${start}` }));
        expect(period).toBeLessThanOrEqual(FLOW.span + FLOW.rest + EPS);
        for (const p of pulses) {
          if (p.delay === 0) continue;
          expect(pulses.some((q) => q.to === p.from && Math.abs(q.delay + q.travel - p.delay) < EPS)).toBe(true);
        }
      }),
    ));

  it('ranks every connection asked for and no other', () =>
    fc.assert(
      fc.property(edges(5), fc.boolean(), fc.array(fc.nat(14), { maxLength: 8 }), (list, timed, asked) => {
        const graph = buildGraph(['n0', 'n1', 'n2', 'n3', 'n4'], list, { timed });
        const ids = new Set(asked.map((i) => `e${i}`));
        const ranks = hopRanks(graph, ids, { fallback: 'n0' });
        expect([...ranks.keys()].sort()).toEqual([...ids].filter((id) => graph.ends.has(id)).sort());
        for (const r of ranks.values()) expect(Number.isInteger(r) && r >= 0).toBe(true);
      }),
    ));
});

it('a glow and a ring only ever grow as they fade out', () =>
  fc.assert(
    fc.property(fraction, fraction, fc.record({ x: int(-500, 500), y: int(-500, 500), width: int(1, 400), height: int(1, 400) }), (a, b, rect) => {
      const [early, late] = [Math.min(a, b), Math.max(a, b)];
      const [g, h] = [early, late].map((k) => glowAt({ rect, radius: 14, tint: 'service' }, k));
      expect(h!.rect.width).toBeGreaterThanOrEqual(g!.rect.width);
      expect(h!.rect.x + h!.rect.width / 2).toBeCloseTo(rect.x + rect.width / 2, 6);
      expect(h!.opacity).toBeLessThanOrEqual(g!.opacity);
      const [r, s] = [early, late].map((k) => ringAt(k, 3, 12));
      expect(s!.r).toBeGreaterThanOrEqual(r!.r);
      expect(s!.opacity).toBeLessThanOrEqual(r!.opacity);
      expect(ringAt(1, 3, 12)).toEqual({ r: 12, opacity: 0 });
    }),
  ));

it('the pulse’s path is the curve the canvas draws, to within half a pixel', () =>
  fc.assert(
    fc.property(orthogonalRoute, fraction, (route, f) => {
      const rounded = roundedPolyline(route, EDGE_RADIUS);
      for (let i = 1; i < route.length - 1; i++) {
        const [prev, cur, next] = [route[i - 1]!, route[i]!, route[i + 1]!];
        const r = Math.min(EDGE_RADIUS, gap(cur, prev) / 2, gap(next, cur) / 2);
        const towards = (to: Point) => ({ x: cur.x + ((to.x - cur.x) / gap(to, cur)) * r, y: cur.y + ((to.y - cur.y) / gap(to, cur)) * r });
        const [a, b] = [towards(prev), towards(next)];
        const u = 1 - f;
        const onCurve = { x: u * u * a.x + 2 * u * f * cur.x + f * f * b.x, y: u * u * a.y + 2 * u * f * cur.y + f * f * b.y };
        expect(offLine(onCurve, rounded)).toBeLessThan(0.5);
      }
    }),
  ));
