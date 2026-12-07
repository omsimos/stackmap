import type { CellLabel, CellPoint, CellRect, TextMetrics } from './cells';

/** An inline label keeps this many cells of line on each side of it, arrowhead included. */
const LABEL_MARGIN = 3;
/** A cut label keeps this many columns of text before its ellipsis, or it says nothing and is dropped. */
const LABEL_MIN_KEPT = 3;
/** What `TextMetrics.truncate` ends a cut string with. */
const ELLIPSIS = '…';

/** Every cell a route passes through, from its point on the `from` card to its point on the `to` card. */
export function routeCells(pts: CellPoint[]): CellPoint[] {
  const cells = pts.slice(0, 1);
  for (let i = 1; i < pts.length; i++) {
    let { x, y } = pts[i - 1]!;
    const to = pts[i]!;
    while (x !== to.x || y !== to.y) {
      if (x !== to.x) x += Math.sign(to.x - x);
      else y += Math.sign(to.y - y);
      cells.push({ x, y });
    }
  }
  return cells;
}

const [UP, DOWN, LEFT, RIGHT, END] = [1, 2, 4, 8, 16];
const towards = (p: CellPoint, q: CellPoint) => (q.x > p.x ? RIGHT : q.x < p.x ? LEFT : q.y > p.y ? DOWN : q.y < p.y ? UP : 0);

/**
 * The cells a label must leave uncovered, so every bend, join, crossing, end and arrowhead stays visible: all route
 * cells but straight horizontal stretches, which a label may sit on.
 */
export function lineMarks(routes: CellPoint[][]): Taken {
  const marks = new Map<string, { p: CellPoint; bits: number }>();
  const mark = (p: CellPoint, bits: number) => {
    const key = `${p.x},${p.y}`;
    const m = marks.get(key) ?? marks.set(key, { p, bits: 0 }).get(key)!;
    m.bits |= bits;
  };
  for (const pts of routes) {
    const cells = routeCells(pts);
    cells.forEach((p, i) => mark(p, (i > 0 ? towards(p, cells[i - 1]!) : END) | (i < cells.length - 1 ? towards(p, cells[i + 1]!) : END)));
    if (cells.length > 1) mark(cells.at(-2)!, END);
  }
  const taken = new Taken();
  for (const { p, bits } of marks.values()) if (bits !== (LEFT | RIGHT)) taken.add({ ...p, w: 1, h: 1 });
  return taken;
}

/** The rects no label may touch, kept by row: a slot reads only its own row, which matters at thousands of marks. */
export class Taken {
  private readonly rows = new Map<number, { blocked: [number, number][]; sorted: boolean }>();

  add(r: CellRect): void {
    for (let y = r.y; y < r.y + r.h; y++) {
      const row = this.rows.get(y) ?? this.rows.set(y, { blocked: [], sorted: true }).get(y)!;
      row.blocked.push([r.x - 1, r.x + r.w]);
      row.sorted = false;
    }
  }

  /** The text columns on row `y` that would bring a pill against a rect, as ranges sorted by start. */
  blockedOn(y: number): readonly [number, number][] {
    const row = this.rows.get(y);
    if (!row) return [];
    if (!row.sorted) {
      row.blocked.sort((p, q) => p[0] - q[0]);
      row.sorted = true;
    }
    return row.blocked;
  }
}

/** The cells a label takes once drawn: its text with a space either side. */
export const pillOf = (l: CellLabel, metrics: TextMetrics): CellRect => ({ x: l.x - 1, y: l.y, w: metrics.width(l.text) + 2, h: 1 });

/**
 * Where a label may sit, best first: inline on a horizontal run (longest first, centred, keeping LABEL_MARGIN cells of
 * line each side), then just right of a vertical run (longest first, on rows from its middle out), then just left of
 * one. `lo`–`hi` bound the text's columns; `at` is where it would rather start. Beside a run, `anchor` names the bound
 * the text must touch, or it reads as another edge's.
 */
interface Slot { y: number; lo: number; hi: number; at: number; anchor?: 'lo' | 'hi' }

function labelSlots(pts: CellPoint[], width: number): Slot[] {
  const runs = pts.slice(0, -1).map((a, i) => ({ a, b: pts[i + 1]!, len: Math.abs(pts[i + 1]!.x - a.x) + Math.abs(pts[i + 1]!.y - a.y) }));
  const longestFirst = (flat: boolean) => runs.filter((r) => (r.a.y === r.b.y) === flat).sort((p, q) => q.len - p.len);
  const inline = longestFirst(true).map((r) => {
    const x0 = Math.min(r.a.x, r.b.x);
    const fits = Math.min(width, r.len - 2 * LABEL_MARGIN);
    return { y: r.a.y, lo: x0 + LABEL_MARGIN, hi: x0 + r.len - LABEL_MARGIN - 1, at: x0 + Math.floor((r.len - fits) / 2) };
  });
  const besideRows = longestFirst(false).map((r) => {
    const [top, bottom] = [Math.min(r.a.y, r.b.y), Math.max(r.a.y, r.b.y)];
    const mid = Math.round((top + bottom) / 2);
    const rows = Array.from({ length: bottom - top + 1 }, (_, i) => top + i).sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid) || p - q);
    return { x: r.a.x, rows };
  });
  const right = besideRows.flatMap(({ x, rows }) => rows.map((y): Slot => ({ y, lo: x + 2, hi: Infinity, at: x + 2, anchor: 'lo' })));
  const left = besideRows.flatMap(({ x, rows }) => rows.map((y): Slot => ({ y, lo: 1, hi: x - 2, at: x - 2, anchor: 'hi' })));
  return [...inline, ...right, ...left];
}

/** The column ranges in a slot the text can take without its pill touching anything taken. */
function openSpans(slot: Slot, taken: Taken): [number, number][] {
  const spans: [number, number][] = [];
  let from = slot.lo;
  for (const [a, b] of taken.blockedOn(slot.y)) {
    if (a > from) spans.push([from, Math.min(a - 1, slot.hi)]);
    from = Math.max(from, b + 1);
    if (from > slot.hi) break;
  }
  if (from <= slot.hi) spans.push([from, slot.hi]);
  return spans.filter(([a, b]) => b >= a && (slot.anchor === 'lo' ? a === slot.lo : slot.anchor === 'hi' ? b === slot.hi : true));
}

/**
 * The first slot with room for the whole label; failing that, the slot with the most room, the label truncated to it.
 * Null when even the cut label would keep fewer than LABEL_MIN_KEPT columns of text.
 */
export function placeLabel(pts: CellPoint[], label: string, metrics: TextMetrics, taken: Taken): CellLabel | null {
  const width = metrics.width(label);
  const slots = labelSlots(pts, width);
  const start = (slot: Slot, [a, b]: [number, number], columns: number) => Math.min(Math.max(slot.at, a), b - columns + 1);
  const put = (slot: Slot, span: [number, number], columns: number): CellLabel => {
    const text = columns >= width ? label : metrics.truncate(label, columns);
    return { x: start(slot, span, metrics.width(text)), y: slot.y, text };
  };
  const open: [number, number][][] = [];
  for (const slot of slots) {
    const spans = openSpans(slot, taken);
    open.push(spans);
    const off = (span: [number, number]) => Math.abs(start(slot, span, width) - slot.at);
    const nearest = spans
      .filter(([a, b]) => b - a + 1 >= width)
      .sort((p, q) => off(p) - off(q))[0];
    if (nearest) return put(slot, nearest, width);
  }
  let best: { slot: Slot; span: [number, number]; room: number } | null = null;
  for (const [i, slot] of slots.entries()) {
    for (const span of open[i]!) {
      const room = span[1] - span[0] + 1;
      if (!best || room > best.room) best = { slot, span, room };
    }
  }
  if (!best) return null;
  const cut = put(best.slot, best.span, best.room);
  return metrics.width(cut.text) - metrics.width(ELLIPSIS) >= LABEL_MIN_KEPT ? cut : null;
}
