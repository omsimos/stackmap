import type { DiagramDraft, DiagramEdge } from '@stackmap/core';
import { routeCells, type CellLayout, type CellPoint, type CellRect, type TextMetrics } from '@stackmap/layout';
import { dimmed, mix, type CellStyle, type Palette } from './palette';
import { printable } from './printable';

/** Nodes and edges drawn at full strength; everything else is dimmed. Null sets dim nothing. */
export interface Focus { nodes: Set<string> | null; edges: Set<string> | null; selected: string | null }
export const NO_FOCUS: Focus = { nodes: null, edges: null, selected: null };
/** A dot of the background grid every `GRID.x` columns and `GRID.y` rows, as the web viewer's stage has. */
const GRID = { x: 6, y: 3 } as const;
/** Row-major cells. A wide character's second cell holds `''`, so a row's text is always `w` columns. */
export interface Raster { w: number; h: number; ch: string[]; st: (CellStyle | null)[] }

const UP = 1, DOWN = 2, LEFT = 4, RIGHT = 8;
const LINE: Record<number, string> = {
  [UP]: '│', [DOWN]: '│', [UP | DOWN]: '│', [LEFT]: '─', [RIGHT]: '─', [LEFT | RIGHT]: '─',
  [DOWN | RIGHT]: '╭', [DOWN | LEFT]: '╮', [UP | RIGHT]: '╰', [UP | LEFT]: '╯',
  [UP | DOWN | RIGHT]: '├', [UP | DOWN | LEFT]: '┤', [LEFT | RIGHT | DOWN]: '┬', [LEFT | RIGHT | UP]: '┴',
  [UP | DOWN | LEFT | RIGHT]: '┼',
};
const DASH: Record<number, string> = { [UP | DOWN]: '┆', [LEFT | RIGHT]: '┄' };
const ARROW: Record<number, string> = { [RIGHT]: '▶', [LEFT]: '◀', [DOWN]: '▼', [UP]: '▲' };
const ROUND = ['╭', '╮', '╰', '╯'] as const;
const SQUARE = ['┌', '┐', '└', '┘'] as const;
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const towards = (p: CellPoint, q: CellPoint) => (q.x > p.x ? RIGHT : q.x < p.x ? LEFT : q.y > p.y ? DOWN : q.y < p.y ? UP : 0);

function exitTee(card: CellRect, p: CellPoint): string | null {
  const [right, bottom] = [card.x + card.w - 1, card.y + card.h - 1];
  const alongTop = p.x > card.x && p.x < right;
  const alongSide = p.y > card.y && p.y < bottom;
  if (alongTop && p.y === bottom) return '┬';
  if (alongTop && p.y === card.y) return '┴';
  if (alongSide && p.x === right) return '├';
  if (alongSide && p.x === card.x) return '┤';
  return null;
}

function groupDepth(draft: DiagramDraft, id: string | undefined): number {
  const parent = draft.groups?.find((g) => g.id === id)?.parent;
  return parent ? 1 + groupDepth(draft, parent) : 0;
}

function canvas(w: number, h: number, metrics: TextMetrics) {
  const ch = new Array<string>(w * h).fill(' ');
  const st = new Array<CellStyle | null>(w * h).fill(null);
  const blank = (i: number) => {
    ch[i] = ' ';
    st[i] = null;
  };
  /** One cell; a wide character this splits loses its other half. */
  const put = (x: number, y: number, c: string, style: CellStyle | null) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * w + x;
    if (ch[i] === '') blank(i - 1);
    if (x + 1 < w && ch[i + 1] === '') blank(i + 1);
    ch[i] = c;
    st[i] = style;
  };
  /** Every diagram string reaches the grid through here. */
  const write = (x: number, y: number, raw: string, style: CellStyle, columns = Infinity) => {
    const text = printable(raw);
    let cx = x;
    for (const { segment } of graphemes.segment(columns === Infinity ? text : metrics.truncate(text, Math.max(0, columns)))) {
      const width = metrics.width(segment);
      if (cx + width > w) break;
      if (width === 0) continue;
      put(cx, y, segment, style);
      for (let k = 1; k < width; k++) put(cx + k, y, '', style);
      cx += width;
    }
  };
  const box = (rc: CellRect, style: CellStyle, [tl, tr, bl, br]: readonly string[]) => {
    const [right, bottom] = [rc.x + rc.w - 1, rc.y + rc.h - 1];
    for (let x = rc.x + 1; x < right; x++) {
      put(x, rc.y, '─', style);
      put(x, bottom, '─', style);
    }
    for (let y = rc.y + 1; y < bottom; y++) {
      put(rc.x, y, '│', style);
      put(right, y, '│', style);
    }
    put(rc.x, rc.y, tl!, style);
    put(right, rc.y, tr!, style);
    put(rc.x, bottom, bl!, style);
    put(right, bottom, br!, style);
  };
  const clear = (rc: CellRect) => {
    for (let y = rc.y; y < rc.y + rc.h; y++) for (let x = rc.x; x < rc.x + rc.w; x++) put(x, y, ' ', null);
  };
  return { ch, st, put, write, box, clear };
}

/** `painted` fills groups and cards and dots the empty page, for the view; `--print` leaves it out to stay plain text. */
export function rasterize(layout: CellLayout, palette: Palette, focus: Focus, metrics: TextMetrics, painted = false): Raster {
  const { draft, width: w, height: h } = layout;
  const { ch, st, put, write, box, clear } = canvas(w, h, metrics);
  const ground = new Array<string | null>(w * h).fill(palette.surface.page);
  /** Null covers a rect without painting it, so no grid dot shows through a card out of focus. */
  const fill = (rc: CellRect, color: string | null) => {
    for (let y = Math.max(0, rc.y); y < Math.min(h, rc.y + rc.h); y++) {
      for (let x = Math.max(0, rc.x); x < Math.min(w, rc.x + rc.w); x++) {
        const i = y * w + x;
        ground[i] = color ?? (ground[i] === palette.surface.page ? null : ground[i]!);
      }
    }
  };
  const isDimmed = (id: string) => focus.nodes !== null && !focus.nodes.has(id);
  const edgeDimmed = (id: string) => focus.edges !== null && !focus.edges.has(id);
  const forNode = (id: string, style: CellStyle) => (focus.nodes !== null && !focus.nodes.has(id) ? dimmed(style) : style);
  const forEdge = (e: DiagramEdge, style: CellStyle) => (edgeDimmed(e.id) ? dimmed(style) : style);

  const groups = [...(draft.groups ?? [])].sort((a, b) => groupDepth(draft, a.id) - groupDepth(draft, b.id));
  for (const g of groups) {
    const rc = layout.groups[g.id];
    if (!rc) continue;
    fill(rc, palette.surface.group);
    box(rc, g.tone === 'security' ? palette.tone.security : palette.group, SQUARE);
  }

  for (const [id, line] of Object.entries(layout.lifelines ?? {})) {
    for (let y = line.top; y < line.bottom; y++) put(line.x, y, '┆', forNode(id, palette.group));
  }

  const mask = new Uint8Array(w * h);
  const solid = new Uint8Array(w * h);
  const stroke = new Array<CellStyle | undefined>(w * h);
  const arrows: { at: CellPoint; c: string; style: CellStyle }[] = [];
  const exits: { from: string; at: CellPoint; style: CellStyle }[] = [];
  // Focused edges go last, so a cell they share with a dimmed edge takes their style.
  const edges = [...draft.edges].sort((a, b) => Number(!edgeDimmed(a.id)) - Number(!edgeDimmed(b.id)));
  for (const e of edges) {
    // The route's ends lie on the cards' borders (sequence: on the lifelines), which stay visible.
    const cells = routeCells(layout.edges[e.id] ?? []);
    if (cells.length < 3) continue;
    const base = forEdge(e, e.tone ? palette.tone[e.tone] : palette.edge);
    const style = e.kind === 'return' ? dimmed(base) : base;
    for (let i = 1; i < cells.length - 1; i++) {
      const p = cells[i]!;
      if (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h) continue;
      const at = p.y * w + p.x;
      mask[at]! |= towards(p, cells[i - 1]!) | towards(p, cells[i + 1]!);
      if (e.kind !== 'async' && e.kind !== 'return') solid[at] = 1;
      stroke[at] = style;
    }
    const last = cells.at(-2)!;
    arrows.push({ at: last, c: ARROW[towards(last, cells.at(-1)!)]!, style });
    exits.push({ from: e.from, at: cells[0]!, style });
  }
  for (let i = 0; i < mask.length; i++) {
    const m = mask[i]!;
    if (m) put(i % w, Math.floor(i / w), (!solid[i] && DASH[m]) || LINE[m] || '┼', stroke[i]!);
  }
  for (const a of arrows) put(a.at.x, a.at.y, a.c, a.style);

  for (const g of draft.groups ?? []) {
    const rc = layout.groups[g.id];
    if (rc) write(rc.x + 2, rc.y, ` ${g.label} `, g.tone === 'security' ? palette.tone.security : { ...palette.group, bold: true }, rc.w - 4);
  }
  for (const s of Object.values(layout.stages)) write(s.x - 1, s.y, ` ${s.text} `, { ...palette.muted, bold: true });
  for (const e of draft.edges) {
    const label = layout.labels[e.id];
    if (label) write(label.x - 1, label.y, ` ${label.text} `, forEdge(e, e.tone ? palette.tone[e.tone] : palette.muted));
  }

  for (const n of draft.nodes) {
    const rc = layout.nodes[n.id];
    if (!rc) continue;
    const accent = forNode(n.id, { fg: palette.accent(n.type) });
    const colors = palette.card(n.type);
    // Out of focus, a card loses its fill: what is in focus stands out as solid tiles.
    if (painted) fill(rc, isDimmed(n.id) ? null : colors.fill);
    const border = painted && focus.selected !== n.id ? forNode(n.id, { fg: colors.border }) : accent;
    const chip = painted && !isDimmed(n.id) ? { ...accent, bg: colors.tile } : accent;
    clear(rc);
    box(rc, focus.selected === n.id ? forNode(n.id, palette.selected) : border, ROUND);
    // A compact card is as wide as its title: a type chip that would be cut is left out, the border keeps the tint.
    if (metrics.width(n.type) + 2 <= rc.w - 4) write(rc.x + 2, rc.y, ` ${n.type} `, chip);
    write(rc.x + 2, rc.y + 1, n.card.title, forNode(n.id, { ...palette.text, bold: true }), rc.w - 4);
    if (n.card.subtitle && rc.h > 3) write(rc.x + 2, rc.y + 2, n.card.subtitle, forNode(n.id, palette.muted), rc.w - 4);
  }

  for (const x of exits) {
    const card = layout.nodes[x.from];
    const tee = card && exitTee(card, x.at);
    const border = ch[x.at.y * w + x.at.x];
    // The type label sits on the top border: a tee there would cut it.
    if (tee && (border === '─' || border === '│')) put(x.at.x, x.at.y, tee, x.style);
  }
  if (painted) paintGround(ch, st, ground, w, palette);
  return { w, h, ch, st };
}

/** Dots the empty page, then gives every cell its ground as background; equal styles stay one object, so runs stay long. */
function paintGround(ch: string[], st: (CellStyle | null)[], covered: (string | null)[], w: number, palette: Palette) {
  const ground = covered.map((g) => g ?? palette.surface.page);
  // Half the web stage's grid: a cell-sized dot weighs more than the web's hairline one.
  const dot: CellStyle = { fg: mix(palette.surface.grid, palette.surface.page, 0.5) };
  const grounded = new Map<CellStyle | null, Map<string, CellStyle>>();
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] === ' ' && covered[i] === palette.surface.page && (i % w) % GRID.x === 0 && Math.floor(i / w) % GRID.y === 0) {
      ch[i] = '·';
      st[i] = dot;
    }
    const style = st[i] ?? null;
    if (style?.bg) continue;
    let byGround = grounded.get(style);
    if (!byGround) grounded.set(style, (byGround = new Map()));
    let next = byGround.get(ground[i]!);
    if (!next) byGround.set(ground[i]!, (next = { ...style, bg: ground[i] }));
    st[i] = next;
  }
}

export function rasterText({ w, h, ch }: Raster): string {
  let out = '';
  for (let y = 0; y < h; y++) out += `${ch.slice(y * w, (y + 1) * w).join('').trimEnd()}\n`;
  return out;
}
