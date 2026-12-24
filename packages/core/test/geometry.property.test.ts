import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { polylineMidpoint, round, roundedOrthogonalPath } from '../src/geometry';
import type { Point } from '../src/types';

const coordinate = fc.integer({ min: -200_000, max: 200_000 }).map((n) => n / 100);
/** An orthogonal route as layouts give it: repeated points, turns back and tiny steps included. */
const route = fc
  .tuple(fc.record({ x: coordinate, y: coordinate }), fc.array(fc.tuple(fc.boolean(), fc.oneof(coordinate, fc.constantFrom(0, 0.01, -0.02))), { minLength: 1, maxLength: 8 }))
  .map(([start, steps]) => steps.reduce<Point[]>((pts, [flat, by]) => [...pts, flat ? { x: round(pts.at(-1)!.x + by), y: pts.at(-1)!.y } : { x: pts.at(-1)!.x, y: round(pts.at(-1)!.y + by) }], [start]))
  .filter((pts) => pts.some((p) => p.x !== pts[0]!.x || p.y !== pts[0]!.y));

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const lengthOf = (pts: Point[]) => pts.slice(1).reduce((sum, p, i) => sum + dist(pts[i]!, p), 0);
/** How far along the route a point lies, or null when it is off it by more than rounding. */
const along = (pts: Point[], p: Point) => {
  let before = 0;
  const hits: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!];
    if (dist(a, p) + dist(p, b) - dist(a, b) < 0.02) hits.push(before + dist(a, p));
    before += dist(a, b);
  }
  return hits;
};

it('rounding a coordinate twice changes nothing', async () => {
  await fc.assert(
    fc.property(fc.oneof(fc.double({ min: -1e9, max: 1e9, noNaN: true }), fc.integer({ min: -1e8, max: 1e8 }).map((n) => n / 1e4)), (n) => {
      expect(round(round(n))).toBe(round(n));
    }),
  );
});

describe('a rounded path', () => {
  const commands = (d: string) => [...d.matchAll(/([MLQ]) ([^MLQ]+)/g)].map(([, op, args]) => ({ op, n: args!.trim().split(' ').map(Number) }));

  it('starts and ends where the route does, with finite numbers throughout', async () => {
    await fc.assert(
      fc.property(route, fc.integer({ min: 0, max: 40 }), (pts, radius) => {
        const cs = commands(roundedOrthogonalPath(pts, radius));
        expect(cs.flatMap((c) => c.n).every(Number.isFinite)).toBe(true);
        expect(cs[0]).toEqual({ op: 'M', n: [round(pts[0]!.x) + 0, round(pts[0]!.y) + 0] });
        expect(cs.at(-1)).toEqual({ op: 'L', n: [round(pts.at(-1)!.x) + 0, round(pts.at(-1)!.y) + 0] });
      }),
    );
  });

  it('rounds each corner by the radius, or half its shorter side where that is less', async () => {
    await fc.assert(
      fc.property(route, fc.integer({ min: 0, max: 40 }), (pts, radius) => {
        const cs = commands(roundedOrthogonalPath(pts, radius));
        const bends = cs.flatMap((c, i) => (c.op === 'Q' ? [{ c, from: cs[i - 1]!.n }] : []));
        const corners = pts.filter((p, i) => i === 0 || dist(p, pts[i - 1]!) > 0);
        expect(bends).toHaveLength(corners.length - 2);
        bends.forEach(({ c, from }, i) => {
          const [before, corner, after] = corners.slice(i, i + 3) as [Point, Point, Point];
          expect(c.n.slice(0, 2)).toEqual([corner.x + 0, corner.y + 0]);
          const limit = Math.min(radius, dist(before, corner) / 2, dist(corner, after) / 2);
          expect(Math.abs(dist({ x: from[0]!, y: from[1]! }, corner) - limit)).toBeLessThan(0.02);
          expect(Math.abs(dist({ x: c.n[2]!, y: c.n[3]! }, corner) - limit)).toBeLessThan(0.02);
        });
      }),
    );
  });
});

it('the midpoint lies on the route, half its length from either end', async () => {
  await fc.assert(
    fc.property(route, (pts) => {
      const middle = polylineMidpoint(pts);
      expect(along(pts, middle).some((d) => Math.abs(d - lengthOf(pts) / 2) < 0.05)).toBe(true);
    }),
  );
});
