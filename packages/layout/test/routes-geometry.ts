import type { Point, Rect } from '@stackmap/core';
import { labelWidth } from '../src/labels';

export type Run = readonly [Point, Point];
export const runsOf = (route: Point[]): Run[] => route.slice(1).map((b, i) => [route[i]!, b] as const);
export const runLength = ([a, b]: Run) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
export const portRuns = (route: Point[]): Run[] => [
  [route[0]!, route[1]!],
  [route.at(-1)!, route.at(-2)!],
];

export const crosses = ([a, b]: Run, r: Rect) =>
  Math.max(a.x, b.x) > r.x && Math.min(a.x, b.x) < r.x + r.width && Math.max(a.y, b.y) > r.y && Math.min(a.y, b.y) < r.y + r.height;
export const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
export const inflated = (r: Rect, by: number): Rect => ({ x: r.x - by, y: r.y - by, width: r.width + 2 * by, height: r.height + 2 * by });

/** Coordinates are rounded to a hundredth, so sums of them can be off by one in the last place. */
const ROUNDING = 0.02;
export const holds = (outer: Rect, inner: Rect) =>
  inner.x >= outer.x - ROUNDING &&
  inner.y >= outer.y - ROUNDING &&
  inner.x + inner.width <= outer.x + outer.width + ROUNDING &&
  inner.y + inner.height <= outer.y + outer.height + ROUNDING;
export const box = (size: { width: number; height: number }): Rect => ({ x: 0, y: 0, ...size });
export const spanOf = (route: Point[]): Rect => {
  const [xs, ys] = [route.map((p) => p.x), route.map((p) => p.y)];
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
};

export const pill = (at: Point, text: string): Rect => ({ x: at.x - labelWidth(text) / 2, y: at.y - 10, width: labelWidth(text), height: 20 });

/** How far two axis-aligned runs lie over each other on one line. */
export function sharedLength([a, b]: Run, [c, d]: Run): number {
  for (const [across, along] of [['x', 'y'], ['y', 'x']] as const) {
    if (a[across] !== b[across] || c[across] !== d[across] || Math.abs(a[across] - c[across]) >= 0.5) continue;
    return Math.max(0, Math.min(Math.max(a[along], b[along]), Math.max(c[along], d[along])) - Math.max(Math.min(a[along], b[along]), Math.min(c[along], d[along])));
  }
  return 0;
}

/** What makes a route draw badly: a slanted run, a repeated point, or a bend that doesn't turn. */
export function flaws(route: Point[]): string[] {
  const slanted = runsOf(route).filter(([a, b]) => a.x !== b.x && a.y !== b.y).map(([a, b]) => `slant ${a.x},${a.y} to ${b.x},${b.y}`);
  const repeated = runsOf(route).filter((run) => runLength(run) === 0).map(([a]) => `repeats ${a.x},${a.y}`);
  const straight = route.slice(1, -1).filter((p, i) => {
    const [before, after] = [route[i]!, route[i + 2]!];
    return (before.x === p.x && p.x === after.x) || (before.y === p.y && p.y === after.y);
  });
  return [...slanted, ...repeated, ...straight.map((p) => `no turn at ${p.x},${p.y}`)];
}
