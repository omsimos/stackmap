import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { lineMarks, pillOf, placeLabel, routeCells, Taken } from '../src/cell-labels';
import type { CellPoint, CellRect } from '../src/index';
import { cellsOf, label, meets, rect, right, route, terminal } from './cells-arbitraries';

const pillAt = (x: number, y: number, columns: number): CellRect => ({ x: x - 1, y, w: columns + 2, h: 1 });
const keyOf = (p: CellPoint) => `${p.x},${p.y}`;

/** Where a text of `columns` may start: in a level run with three cells of line either side, or next to an upright one. */
function starts(pts: CellPoint[], columns: number): CellPoint[] {
  return pts.slice(1).flatMap((b, i) => {
    const a = pts[i]!;
    const [lo, hi] = a.y === b.y ? [Math.min(a.x, b.x), Math.max(a.x, b.x)] : [Math.min(a.y, b.y), Math.max(a.y, b.y)];
    if (a.y === b.y) return Array.from({ length: Math.max(0, hi - lo - 5 - columns) }, (_, k) => ({ x: lo + 3 + k, y: a.y }));
    return Array.from({ length: hi - lo + 1 }, (_, k) => lo + k).flatMap((y) => [{ x: a.x + 2, y }, { x: a.x - 1 - columns, y }]);
  });
}
const roomFor = (pts: CellPoint[], columns: number, blocked: CellRect[]) =>
  starts(pts, columns).filter((s) => s.x >= 1 && !blocked.some((r) => meets(pillAt(s.x, s.y, columns), r)));

/** One level run, often too short for its label. */
const shortRun = fc.record({ x: fc.integer({ min: 2, max: 9 }), length: fc.integer({ min: 5, max: 16 }) }).map(({ x, length }) => [{ x, y: 5 }, { x: x + length, y: 5 }]);
const scene = fc.record({ own: fc.oneof({ weight: 2, arbitrary: route }, { weight: 1, arbitrary: shortRun }), others: fc.array(route, { maxLength: 4 }), cards: fc.array(rect, { maxLength: 4 }), text: label });
const place = ({ own, others, cards, text }: { own: CellPoint[]; others: CellPoint[][]; cards: CellRect[]; text: string }) => {
  const taken = lineMarks([own, ...others]);
  for (const c of cards) taken.add(c);
  const marks = markedCells([own, ...others]).map((p) => ({ ...p, w: 1, h: 1 }));
  return { placed: placeLabel(own, text, terminal, taken), blocked: [...cards, ...marks] };
};

/** Cells a label must not hide, by what is drawn there: anything but a line running level straight through. */
function markedCells(routes: CellPoint[][]): CellPoint[] {
  const cells = new Map<string, CellPoint>();
  const plain = new Set<string>();
  const marked = new Set<string>();
  for (const pts of routes) {
    const path = cellsOf(pts);
    path.forEach((p, i) => {
      const [before, after] = [path[i - 1], path[i + 1]];
      const arrowhead = i === path.length - 2;
      const through = before && after && before.y === p.y && after.y === p.y && before.x !== after.x && !arrowhead;
      cells.set(keyOf(p), p);
      (through ? plain : marked).add(keyOf(p));
    });
  }
  return [...cells].filter(([k]) => marked.has(k)).map(([, p]) => p);
}

it('a route passes through every cell between its points, one step at a time', async () => {
  await fc.assert(
    fc.property(route, (pts) => {
      expect(routeCells(pts)).toEqual(cellsOf(pts));
    }),
  );
});

it('marks are the ends, arrowheads, turns, uprights, joins and crossings of all routes together', async () => {
  await fc.assert(
    fc.property(fc.array(route, { minLength: 1, maxLength: 5 }), (routes) => {
      const taken = lineMarks(routes);
      const marked = new Set(markedCells(routes).map(keyOf));
      for (const p of routes.flatMap(cellsOf)) expect(taken.blockedOn(p.y).some(([a, b]) => a === p.x - 1 && b === p.x + 1), keyOf(p)).toBe(marked.has(keyOf(p)));
    }),
  );
});

it('what is taken on a row is every rect on it, left to right, whatever the order they came in', async () => {
  await fc.assert(
    fc.property(fc.array(rect, { maxLength: 12 }), fc.integer({ min: 0, max: 45 }), (rects, y) => {
      const taken = new Taken();
      const half = rects.length >> 1;
      for (const r of rects.slice(0, half)) taken.add(r);
      taken.blockedOn(y);
      for (const r of rects.slice(half)) taken.add(r);
      const on = rects.filter((r) => r.y <= y && y < r.y + r.h).map((r) => [r.x - 1, right(r) + 1]);
      const order = (p: number[], q: number[]) => p[0]! - q[0]! || p[1]! - q[1]!;
      expect([...taken.blockedOn(y)].sort(order)).toEqual(on.sort(order));
      expect(taken.blockedOn(y).map((r) => r[0])).toEqual(on.map((r) => r[0]));
    }),
  );
});

describe('a label', () => {
  it('covers nothing taken, and lies on or right beside its own line', async () => {
    await fc.assert(
      fc.property(scene, (s) => {
        const { placed, blocked } = place(s);
        if (!placed) return;
        for (const r of blocked) expect(meets(pillOf(placed, terminal), r), JSON.stringify(r)).toBe(false);
        expect(starts(s.own, terminal.width(placed.text)).map(keyOf)).toContain(keyOf(placed));
      }),
      { numRuns: 500 },
    );
  });

  it('is whole wherever there is room for all of it', async () => {
    await fc.assert(
      fc.property(scene, (s) => {
        const { placed, blocked } = place(s);
        expect(placed?.text === s.text).toBe(roomFor(s.own, terminal.width(s.text), blocked).length > 0);
      }),
      { numRuns: 500 },
    );
  });

  it('is else cut to the widest room there is, or left out when that keeps under three columns of it', async () => {
    await fc.assert(
      fc.property(scene, (s) => {
        const { placed, blocked } = place(s);
        const width = terminal.width(s.text);
        const room = Array.from({ length: width }, (_, i) => width - i).find((columns) => roomFor(s.own, columns, blocked).length > 0) ?? 0;
        const cut = terminal.truncate(s.text, room);
        expect(placed?.text ?? null).toBe(room > 0 && (room === width || terminal.width(cut) - 1 >= 3) ? cut : null);
      }),
      { numRuns: 4000 },
    );
  });
});

it('a line of any length is marked and searched, end to end', () => {
  const length = 30_000;
  const tall = [{ x: 20, y: 0 }, { x: 20, y: length }];
  const taken = lineMarks([tall]);
  for (const x of [18, 22]) taken.add({ x, y: 0, w: 1, h: length });
  expect(placeLabel(tall, 'orders', terminal, taken)).toEqual({ x: 22, y: length, text: 'orders' });
}, 10_000);
