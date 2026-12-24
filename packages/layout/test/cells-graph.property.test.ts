import type { DiagramDraft } from '@stackmap/core';
import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import { lineMarks, pillOf } from '../src/cell-labels';
import { layoutCells, type CellLayout, type CellPoint, type CellRect } from '../src/index';
import { bottom, cellsOf, contains, meets, nested, right, stagedDown, terminal } from './cells-arbitraries';
import { elkDraft } from './elk-arbitrary';

const touches = (p: CellPoint, r: CellRect) => meets({ ...p, w: 1, h: 1 }, r);
const isCorner = (p: CellPoint, r: CellRect) => (p.x === r.x || p.x === right(r)) && (p.y === r.y || p.y === bottom(r));
const inside = (p: CellPoint, r: CellRect) => p.x > r.x && p.x < right(r) && p.y > r.y && p.y < bottom(r);
const pairs = <T>(xs: T[]) => xs.flatMap((a, i) => xs.slice(i + 1).map((b) => [a, b] as const));

let layouts: CellLayout[];
const each = (check: (l: CellLayout) => void) => {
  for (const l of layouts)
    try {
      check(l);
    } catch (cause) {
      throw new Error(`in ${JSON.stringify(l.draft)}`, { cause });
    }
};

beforeAll(async () => {
  const drafts: DiagramDraft[] = [
    ...(await fc.sample(elkDraft({ nodes: 7, edges: 10 }), { numRuns: 60 })),
    ...(await fc.sample(stagedDown, { numRuns: 300 })),
    ...(await fc.sample(nested, { numRuns: 30 })),
  ];
  layouts = [];
  for (const d of drafts) layouts.push(await layoutCells(d, terminal));
}, 60_000);

describe('a graph in cells', () => {
  it('keeps cards apart, groups around their members and everything on the page', () =>
    each((l) => {
      const page = { x: 0, y: 0, w: l.width, h: l.height };
      for (const [a, b] of pairs(Object.values(l.nodes))) expect(meets(a, b)).toBe(false);
      for (const n of l.draft.nodes) expect(contains(n.group ? l.groups[n.group]! : page, l.nodes[n.id]!), n.id).toBe(true);
      for (const g of l.draft.groups ?? []) expect(contains(g.parent ? l.groups[g.parent]! : page, l.groups[g.id]!), g.id).toBe(true);
      for (const label of [...Object.values(l.labels), ...Object.values(l.stages)]) expect(contains(page, pillOf(label, terminal)), label.text).toBe(true);
      for (const p of Object.values(l.edges).flatMap(cellsOf)) expect(touches(p, page)).toBe(true);
    }));

  it('draws every edge in level and upright runs, from a side of one card to a side of the other, off their corners', () =>
    each((l) => {
      for (const e of l.draft.edges) {
        const pts = l.edges[e.id]!;
        pts.slice(1).forEach((p, i) => {
          expect((p.x === pts[i]!.x) !== (p.y === pts[i]!.y), e.id).toBe(true);
        });
        for (const [end, card] of [[pts[0]!, l.nodes[e.from]!], [pts.at(-1)!, l.nodes[e.to]!]] as const) {
          expect(touches(end, card) && !inside(end, card), `${e.id} on a border`).toBe(true);
          expect(isCorner(end, card), `${e.id} on a corner`).toBe(false);
        }
      }
    }));

  it('draws a self-loop outside its card', () =>
    each((l) => {
      for (const e of l.draft.edges.filter((x) => x.from === x.to)) expect(cellsOf(l.edges[e.id]!).filter((p) => !touches(p, l.nodes[e.from]!)).length, e.id).toBeGreaterThan(0);
    }));

  it('writes labels clear of cards, stage titles, each other and all of a line but its level runs', () =>
    each((l) => {
      const pills = Object.values(l.labels).map((x) => pillOf(x, terminal));
      const titles = Object.values(l.stages).map((x) => pillOf(x, terminal));
      const marks = lineMarks(Object.values(l.edges));
      for (const p of pills) {
        for (const other of [...Object.values(l.nodes), ...titles]) expect(meets(p, other)).toBe(false);
        expect(marks.blockedOn(p.y).filter(([a, b]) => a + 1 <= right(p) && b - 1 >= p.x)).toEqual([]);
      }
      for (const [a, b] of pairs([...pills, ...titles])) expect(meets(a, b)).toBe(false);
    }));

  it('keeps enough of every label to read, or leaves it out', () =>
    each((l) => {
      for (const e of l.draft.edges) {
        const placed = l.labels[e.id];
        if (placed && placed.text !== e.label) {
          expect(placed.text.endsWith('…')).toBe(true);
          expect(e.label!.startsWith(placed.text.slice(0, -1))).toBe(true);
          expect(terminal.width(placed.text)).toBeGreaterThan(3);
        }
      }
    }));
});
