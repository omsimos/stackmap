import type { DiagramDraft, DiagramEdge } from '@stackmap/core';
import * as fc from 'fast-check';
import type { CellPoint, CellRect, TextMetrics } from '../src/index';

const columnsOf = (ch: string) => (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\u{1f300}-\u{1faff}]/u.test(ch) ? 2 : 1);

/** A terminal's idea of text: CJK and emoji two columns wide, everything else one. */
export const terminal: TextMetrics = {
  width: (text) => [...text].reduce((sum, ch) => sum + columnsOf(ch), 0),
  truncate: (text, columns) => {
    if (terminal.width(text) <= columns) return text;
    let out = '';
    for (const ch of text) {
      if (terminal.width(out + ch) > columns - 1) break;
      out += ch;
    }
    return `${out}…`;
  },
};

export const label = fc.oneof(
  fc.string({ unit: fc.constantFrom(...'reads /orders'), minLength: 1, maxLength: 24 }),
  fc.string({ unit: fc.constantFrom('注', '文', 'o', 'k', '🚀'), minLength: 1, maxLength: 12 }),
);

const at = fc.integer({ min: 2, max: 40 });
/** An orthogonal route over cells, as `cellRoute` leaves one: turning at every point. */
export const route: fc.Arbitrary<CellPoint[]> = fc
  .record({ start: fc.record({ x: at, y: at }), flatFirst: fc.boolean(), steps: fc.array(fc.tuple(fc.integer({ min: 1, max: 24 }), fc.boolean()), { minLength: 1, maxLength: 5 }) })
  .map(({ start, flatFirst, steps }) => {
    const pts = [start];
    steps.forEach(([by, back], i) => {
      const { x, y } = pts.at(-1)!;
      const flat = flatFirst === (i % 2 === 0);
      const v = flat ? x : y;
      const next = back && v - by >= 2 ? v - by : v + by;
      pts.push(flat ? { x: next, y } : { x, y: next });
    });
    return pts;
  });

export const rect: fc.Arbitrary<CellRect> = fc.record({ x: at, y: at, w: fc.integer({ min: 1, max: 14 }), h: fc.integer({ min: 1, max: 4 }) });

export const right = (r: CellRect) => r.x + r.w - 1;
export const bottom = (r: CellRect) => r.y + r.h - 1;
export const meets = (a: CellRect, b: CellRect) => a.x <= right(b) && b.x <= right(a) && a.y <= bottom(b) && b.y <= bottom(a);
export const contains = (outer: CellRect, inner: CellRect) => outer.x <= inner.x && outer.y <= inner.y && right(inner) <= right(outer) && bottom(inner) <= bottom(outer);

/** Every cell of an orthogonal route in order, corners once. */
export function cellsOf(pts: CellPoint[]): CellPoint[] {
  return pts.flatMap((p, i) => {
    if (i === 0) return [p];
    const from = pts[i - 1]!;
    const [dx, dy] = [Math.sign(p.x - from.x), Math.sign(p.y - from.y)];
    const steps = Math.abs(p.x - from.x) + Math.abs(p.y - from.y);
    return Array.from({ length: steps }, (_, k) => ({ x: from.x + dx * (k + 1), y: from.y + dy * (k + 1) }));
  });
}

const flowLabel = fc.option(fc.constantFrom('ok', 'retry', 'needs approval', '注文を確定', 'timeout after 30 seconds'), { nil: undefined, freq: 8 });
const flow = (edges: { from: number; to: number; label: string | undefined }[]) =>
  edges.map(({ from, to, label: text }, i): DiagramEdge => ({ id: `e${i}`, from: `n${from}`, to: `n${to}`, ...(text ? { label: text } : {}) }));

/** Stages top to bottom with titles of any length, some edges passing stages by along their side. */
export const stagedDown: fc.Arbitrary<DiagramDraft> = fc
  .record({
    sizes: fc.array(fc.integer({ min: 1, max: 2 }), { minLength: 2, maxLength: 4 }),
    titles: fc.array(fc.constantFrom('In', 'Fulfilment', 'Warehouse and dispatch'), { minLength: 4, maxLength: 4 }),
    ends: fc.array(fc.record({ from: fc.nat(), to: fc.nat(), label: flowLabel }), { minLength: 5, maxLength: 12 }),
  })
  .map(({ sizes, titles, ends }) => {
    const total = sizes.reduce((a, b) => a + b, 0);
    let next = 0;
    return {
      kind: 'dataflow',
      title: 't',
      direction: 'DOWN',
      nodes: Array.from({ length: total }, (_, i) => ({ id: `n${i}`, type: 'service', card: { title: `N${i}` } })),
      edges: flow(ends.map((e) => ({ from: e.from % total, to: e.to % total, label: e.label })).map((e) => ({ ...e, from: Math.min(e.from, e.to), to: Math.max(e.from, e.to) }))),
      phases: sizes.map((n, i) => ({ id: `p${i}`, label: titles[i]!, nodes: Array.from({ length: n }, () => `n${next++}`) })),
    };
  });

/** Cards of all widths and both heights in nested groups, which ELK places at fractions of a cell. */
export const nested: fc.Arbitrary<DiagramDraft> = fc
  .record({
    across: fc.boolean(),
    cards: fc.array(fc.record({ width: fc.integer({ min: 1, max: 24 }), tall: fc.boolean(), group: fc.constantFrom(undefined, 'outer', 'inner') }), { minLength: 5, maxLength: 9 }),
    ends: fc.array(fc.record({ from: fc.nat(), to: fc.nat(), label: flowLabel }), { minLength: 4, maxLength: 9 }),
  })
  .map(({ across, cards, ends }) => ({
    kind: 'architecture',
    title: 't',
    direction: across ? 'RIGHT' : 'DOWN',
    groups: [{ id: 'outer', label: 'Outer' }, { id: 'inner', label: 'Inner', parent: 'outer' }],
    nodes: cards.map((c, i) => ({ id: `n${i}`, type: 'service', ...(c.group ? { group: c.group } : {}), card: { title: 'x'.repeat(c.width), ...(c.tall ? { subtitle: 's' } : {}) } })),
    edges: flow(ends.map((e) => ({ from: e.from % cards.length, to: e.to % cards.length, label: e.label }))),
  }));
