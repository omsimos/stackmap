import type { ElkExtendedEdge, ElkNode, ElkPoint } from 'elkjs/lib/elk-api';
import { isLaneKind, type DiagramDraft, type DiagramNode } from '@stackmap/core';
import { createElk } from './elk';
import { isLarge, reversedEdges, stagePartitions } from './graph';
import { simplify } from './route';

/** How the terminal measures text: columns a string takes, and the string cut to fit a number of columns. */
export interface TextMetrics {
  width(text: string): number;
  truncate(text: string, columns: number): string;
}
export interface CellRect { x: number; y: number; w: number; h: number }
export interface CellPoint { x: number; y: number }
export interface CellLabel extends CellPoint { text: string }
export interface CellLayout {
  draft: DiagramDraft;
  width: number;
  height: number;
  /** card rectangles, borders included */
  nodes: Record<string, CellRect>;
  groups: Record<string, CellRect>;
  /** orthogonal route in drawn direction: first point on the `from` card's border, last on the `to` card's */
  edges: Record<string, CellPoint[]>;
  /** label text already truncated to fit where it sits */
  labels: Record<string, CellLabel>;
  /** phase id → where its title is written; {} without phases */
  stages: Record<string, CellLabel>;
  /** sequence only: the lifeline's column and the rows it spans */
  lifelines?: Record<string, { x: number; top: number; bottom: number }>;
}

const CARD = { min: 14, max: 30 } as const;
/** RIGHT: labels sit inline on the run between layers, so that gap grows to fit the widest, within these bounds. */
const LABEL_GAP = { min: 10, max: 28, pad: 8 } as const;
/** An inline label keeps this many cells of line on each side of it, arrowhead included. */
const LABEL_MARGIN = 3;
/** A cut label keeps three characters before its ellipsis, or it says nothing and is dropped. */
const LABEL_MIN_CUT = 4;
const GROUP = 'group:';
/** Sequence: a label row, its arrow row and a blank row per message; a self-call loop takes one row more. */
const MESSAGE_ROWS = 3;
/** A self-call's label starts `labelAt` cells right of its lifeline, and its pill ends `margin` cells short of the next. */
const SELF_CALL = { rows: 4, reach: 4, labelAt: 2, margin: 2 } as const;
const LIFELINE_GAP = { min: 6, pad: 4 } as const;

export function cardCells(node: DiagramNode, metrics: TextMetrics): { w: number; h: number } {
  const { title, subtitle } = node.card;
  const widest = Math.max(metrics.width(title) + 4, metrics.width(subtitle ?? '') + 4, metrics.width(node.type) + 6);
  return { w: Math.min(CARD.max, Math.max(CARD.min, widest)), h: subtitle ? 4 : 3 };
}

export async function layoutCells(draft: DiagramDraft, metrics: TextMetrics): Promise<CellLayout> {
  if (isLaneKind(draft.kind)) throw new Error(`layoutCells: ${draft.kind} diagrams are not supported`);
  if (draft.kind === 'sequence') return layoutSequenceCells(draft, metrics);
  return layoutGraphCells(draft, metrics);
}

// A cell is about twice as tall as it is wide, so the gaps differ by axis. Edges keep two cells off a card's interior:
// one cell off, a run would lie on the border that grows round it.
const spacing = (right: boolean, layerGap: number): Record<string, string> => ({
  'elk.spacing.nodeNode': right ? '4' : '6',
  'elk.layered.spacing.nodeNodeBetweenLayers': String(layerGap),
  'elk.spacing.edgeNode': '2',
  'elk.spacing.edgeEdge': right ? '1' : '2',
  'elk.layered.spacing.edgeNodeBetweenLayers': '2',
  'elk.layered.spacing.edgeEdgeBetweenLayers': right ? '2' : '1',
  'elk.spacing.nodeSelfLoop': '2',
});

const loopPort = (edge: string, end: 'out' | 'in') => ({ id: `${edge}:${end}`, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'NORTH' } });

async function layoutGraphCells(draft: DiagramDraft, metrics: TextMetrics): Promise<CellLayout> {
  const right = (draft.direction ?? 'RIGHT') === 'RIGHT';
  const widest = Math.max(0, ...draft.edges.map((e) => metrics.width(e.label ?? '')));
  const gaps = spacing(right, right ? Math.min(LABEL_GAP.max, Math.max(LABEL_GAP.min, widest + LABEL_GAP.pad)) : 4);
  const stages = draft.phases?.length ? stagePartitions(draft) : null;
  const titleWidth = Math.max(0, ...(draft.phases ?? []).map((p) => metrics.width(p.label)));
  const top = 1 + (stages && right ? 2 : 0);
  const left = 2 + (stages && !right ? titleWidth + 4 : 0);
  const root: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': right ? 'RIGHT' : 'DOWN',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.padding': `[top=${top},left=${left},bottom=1,right=2]`,
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'org.eclipse.elk.json.shapeCoords': 'ROOT',
      'org.eclipse.elk.json.edgeCoords': 'ROOT',
      ...(stages ? { 'elk.partitioning.activate': 'true' } : {}),
      ...gaps,
    },
    children: [],
    edges: [],
  };
  const groupNodes = new Map<string, ElkNode>();
  for (const g of draft.groups ?? []) {
    groupNodes.set(g.id, {
      id: `${GROUP}${g.id}`,
      layoutOptions: { 'elk.padding': '[top=3,left=3,bottom=2,right=3]', ...gaps },
      children: [],
      width: metrics.width(g.label) + 6,
      height: 3,
    });
  }
  const containerOf = (group?: string) => (group && groupNodes.get(group)) || root;
  for (const g of draft.groups ?? []) containerOf(g.parent).children!.push(groupNodes.get(g.id)!);
  const loops = new Map<string, string[]>();
  for (const e of draft.edges) if (e.from === e.to) loops.set(e.from, [...(loops.get(e.from) ?? []), e.id]);
  for (const n of draft.nodes) {
    const { w, h } = cardCells(n, metrics);
    const partition = stages?.get(n.id);
    // ELK lays out the interior; the border grows round it afterwards.
    const elkNode: ElkNode = { id: n.id, width: w - 2, height: h - 2, layoutOptions: {} };
    if (partition !== undefined) elkNode.layoutOptions!['elk.partitioning.partition'] = String(partition);
    const own = loops.get(n.id);
    if (own) {
      // ELK puts a self-loop on the side across the flow, a single row tall top-down: pin it to the top, which is wide.
      elkNode.layoutOptions!['elk.portConstraints'] = 'FIXED_SIDE';
      elkNode.ports = own.flatMap((id) => [loopPort(id, 'out'), loopPort(id, 'in')]);
    }
    containerOf(n.group).children!.push(elkNode);
  }
  const reversed = reversedEdges(draft);
  for (const e of draft.edges) {
    const [a, b] = reversed.has(e.id) ? [e.to, e.from] : [e.from, e.to];
    root.edges!.push(a === b ? { id: e.id, sources: [`${e.id}:out`], targets: [`${e.id}:in`] } : { id: e.id, sources: [a], targets: [b] });
  }

  const { elk, dispose } = createElk(isLarge(draft));
  let out: ElkNode;
  try {
    out = await elk.layout(root);
  } finally {
    dispose();
  }

  const nodes: CellLayout['nodes'] = {};
  const groups: CellLayout['groups'] = {};
  const routes = new Map<string, ElkPoint[]>();
  const visit = (c: ElkNode) => {
    for (const child of c.children ?? []) {
      const [x, y] = [cell(child.x!), cell(child.y!)];
      const rect = { x, y, w: cell(child.x! + child.width!) - x, h: cell(child.y! + child.height!) - y };
      if (child.id.startsWith(GROUP)) groups[child.id.slice(GROUP.length)] = rect;
      else nodes[child.id] = { x: rect.x - 1, y: rect.y - 1, w: rect.w + 2, h: rect.h + 2 };
      visit(child);
    }
    for (const e of (c.edges ?? []) as ElkExtendedEdge[]) {
      routes.set(e.id, (e.sections ?? []).flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]));
    }
  };
  visit(out);

  const stageTitles = titleStages(draft, stages, nodes, right, metrics);
  const taken = [...Object.values(nodes), ...Object.values(stageTitles).map((t) => pillOf(t, metrics))];
  const edges: CellLayout['edges'] = {};
  const labels: CellLayout['labels'] = {};
  for (const e of draft.edges) {
    const pts = cellRoute(routes.get(e.id) ?? [], reversed.has(e.id), nodes[e.from]!, nodes[e.to]!);
    edges[e.id] = e.from === e.to && !drawable(pts) ? loopBeside(nodes[e.from]!) : pts;
  }
  taken.push(...lineMarks(Object.values(edges)));
  for (const e of draft.edges) {
    const placed = e.label ? placeLabel(edges[e.id]!, e.label, metrics, taken) : null;
    if (placed) {
      labels[e.id] = placed;
      taken.push(pillOf(placed, metrics));
    }
  }

  // A label beside a vertical run may reach past ELK's bounds.
  const textEnds = [...Object.values(labels), ...Object.values(stageTitles)].map((l) => l.x + metrics.width(l.text) + 2);
  const width = Math.max(cell(out.width!) + 1, ...textEnds);
  return { draft, width, height: cell(out.height!) + 1, nodes, groups, edges, labels, stages: stageTitles };
}

/** Each stage's title above its first column (RIGHT), cut short of the next stage's, or beside its first row (DOWN). */
function titleStages(draft: DiagramDraft, stages: Map<string, number> | null, nodes: CellLayout['nodes'], right: boolean, metrics: TextMetrics): CellLayout['stages'] {
  const titles: CellLayout['stages'] = {};
  const placed = (draft.phases ?? []).flatMap((p, i) => {
    const cards = [...(stages ?? [])].flatMap(([id, part]) => (part === i ? [nodes[id]!] : []));
    return cards.length ? [{ id: p.id, text: p.label, x: Math.min(...cards.map((c) => c.x)), y: Math.min(...cards.map((c) => c.y)) }] : [];
  });
  placed.forEach((s, i) => {
    const next = placed[i + 1];
    titles[s.id] = right ? { x: s.x, y: 1, text: next ? metrics.truncate(s.text, next.x - s.x - 2) : s.text } : { x: 2, y: s.y, text: s.text };
  });
  return titles;
}

/** ELK's float noise (18.5 beside 18.499999999999993) would round one run's two ends to different cells. */
const cell = (v: number) => Math.round(Math.round(v * 1e6) / 1e6);

/** ELK's route in cells, drawn from `from` to `to`, its ends moved from ELK's interior-sized nodes onto the cards. */
function cellRoute(elkPoints: ElkPoint[], flipped: boolean, from: CellRect, to: CellRect): CellPoint[] {
  const pts = simplify(elkPoints.map((p) => ({ x: cell(p.x), y: cell(p.y) })));
  if (flipped) pts.reverse();
  if (pts.length < 2) return pts;
  return offCorners(simplify([ontoBorder(pts[0]!, pts[1]!, from), ...pts.slice(1, -1), ontoBorder(pts.at(-1)!, pts.at(-2)!, to)]), from, to);
}

/** An end on the interior's left or top side sits a cell inside the border: carry it out along its run. */
function ontoBorder(end: CellPoint, next: CellPoint, card: CellRect): CellPoint {
  if (end.y === next.y) return { x: next.x > end.x ? card.x + card.w - 1 : card.x, y: end.y };
  return { x: end.x, y: next.y > end.y ? card.y + card.h - 1 : card.y };
}

type Axis = 'x' | 'y';
const across = (end: CellPoint, next: CellPoint): Axis => (end.y === next.y ? 'y' : 'x');
const withAxis = (p: CellPoint, axis: Axis, v: number): CellPoint => (axis === 'x' ? { x: v, y: p.y } : { x: p.x, y: v });
/** The cells of a card's side, corners excluded, along `axis`. */
const sideMiddle = (card: CellRect, axis: Axis): [number, number] => (axis === 'x' ? [card.x + 1, card.x + card.w - 2] : [card.y + 1, card.y + card.h - 2]);
const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/**
 * ELK may end a route at the far end of the interior's side, which is a corner once the border grows round it: slide
 * the run the end sits on along the border to the side's middle. Runs alternate across and along, so the first and
 * last runs move independently; a lone straight run that can't meet both sides' middles takes a jog halfway.
 */
function offCorners(pts: CellPoint[], from: CellRect, to: CellRect): CellPoint[] {
  if (pts.length < 2) return pts;
  const out = [...pts];
  if (out.length === 2) {
    const [a, b] = out as [CellPoint, CellPoint];
    const axis = across(a, b);
    const [ra, rb] = [sideMiddle(from, axis), sideMiddle(to, axis)];
    const shared: [number, number] = [Math.max(ra[0], rb[0]), Math.min(ra[1], rb[1])];
    if (shared[0] <= shared[1]) return out.map((p) => withAxis(p, axis, clamp(a[axis], shared)));
    const run: Axis = axis === 'x' ? 'y' : 'x';
    const mid = withAxis(a, run, Math.round((a[run] + b[run]) / 2));
    out.splice(1, 0, mid, mid);
  }
  const slide = (end: number, next: number, card: CellRect) => {
    const axis = across(out[end]!, out[next]!);
    const v = clamp(out[end]![axis], sideMiddle(card, axis));
    out[end] = withAxis(out[end]!, axis, v);
    out[next] = withAxis(out[next]!, axis, v);
  };
  slide(0, 1, from);
  slide(out.length - 1, out.length - 2, to);
  return simplify(out);
}

const drawable = (pts: CellPoint[]) => pts.some((p) => p.x !== pts[0]!.x || p.y !== pts[0]!.y);

/** A self-loop ELK had no room for on the card's top (its ports ran off the side): round the top-right corner. */
function loopBeside(card: CellRect): CellPoint[] {
  const [right, top, middle] = [card.x + card.w - 1, card.y, card.y + 1];
  return [{ x: right - 1, y: top }, { x: right - 1, y: top - 1 }, { x: right + 1, y: top - 1 }, { x: right + 1, y: middle }, { x: right, y: middle }];
}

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
function lineMarks(routes: CellPoint[][]): CellRect[] {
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
  return [...marks.values()].filter((m) => m.bits !== (LEFT | RIGHT)).map(({ p }) => ({ ...p, w: 1, h: 1 }));
}

/** The cells a label takes once drawn: its text with a space either side. */
const pillOf = (l: CellLabel, metrics: TextMetrics): CellRect => ({ x: l.x - 1, y: l.y, w: metrics.width(l.text) + 2, h: 1 });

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
function openSpans(slot: Slot, taken: CellRect[]): [number, number][] {
  const blocked = taken
    .filter((r) => slot.y >= r.y && slot.y < r.y + r.h)
    .map((r): [number, number] => [r.x - 1, r.x + r.w])
    .sort((p, q) => p[0] - q[0]);
  const spans: [number, number][] = [];
  let from = slot.lo;
  for (const [a, b] of blocked) {
    if (a > from) spans.push([from, Math.min(a - 1, slot.hi)]);
    from = Math.max(from, b + 1);
    if (from > slot.hi) break;
  }
  if (from <= slot.hi) spans.push([from, slot.hi]);
  return spans.filter(([a, b]) => b >= a && (slot.anchor === 'lo' ? a === slot.lo : slot.anchor === 'hi' ? b === slot.hi : true));
}

/**
 * The first slot with room for the whole label; failing that, the slot with the most room, the label truncated to it.
 * Null when no slot has LABEL_MIN_CUT free columns.
 */
function placeLabel(pts: CellPoint[], label: string, metrics: TextMetrics, taken: CellRect[]): CellLabel | null {
  const width = metrics.width(label);
  const slots = labelSlots(pts, width);
  const start = (slot: Slot, [a, b]: [number, number], columns: number) => Math.min(Math.max(slot.at, a), b - columns + 1);
  const put = (slot: Slot, span: [number, number], columns: number): CellLabel => {
    const text = columns >= width ? label : metrics.truncate(label, columns);
    return { x: start(slot, span, metrics.width(text)), y: slot.y, text };
  };
  for (const slot of slots) {
    const off = (span: [number, number]) => Math.abs(start(slot, span, width) - slot.at);
    const nearest = openSpans(slot, taken)
      .filter(([a, b]) => b - a + 1 >= width)
      .sort((p, q) => off(p) - off(q))[0];
    if (nearest) return put(slot, nearest, width);
  }
  let best: { slot: Slot; span: [number, number]; room: number } | null = null;
  for (const slot of slots) {
    for (const span of openSpans(slot, taken)) {
      const room = span[1] - span[0] + 1;
      if (!best || room > best.room) best = { slot, span, room };
    }
  }
  return best && best.room >= LABEL_MIN_CUT ? put(best.slot, best.span, best.room) : null;
}

/** Participants in one row of cards, a lifeline under each, and one message every MESSAGE_ROWS rows in draft order. */
function layoutSequenceCells(draft: DiagramDraft, metrics: TextMetrics): CellLayout {
  const order = draft.nodes.map((n) => n.id);
  const index = new Map(order.map((id, i) => [id, i]));
  const gaps: number[] = order.slice(1).map(() => LIFELINE_GAP.min);
  for (const e of draft.edges) {
    const [from, to] = [index.get(e.from)!, index.get(e.to)!];
    const [a, b] = [Math.min(from, to), Math.max(from, to)];
    const need = metrics.width(e.label ?? '') + LIFELINE_GAP.pad;
    if (a === b) {
      if (a < gaps.length) gaps[a] = Math.max(gaps[a]!, need + SELF_CALL.labelAt - SELF_CALL.margin);
      continue;
    }
    for (let i = a; i < b; i++) gaps[i] = Math.max(gaps[i]!, Math.ceil(need / (b - a)));
  }

  const nodes: CellLayout['nodes'] = {};
  const centres: number[] = [];
  let next = 2;
  draft.nodes.forEach((n, i) => {
    const size = cardCells(n, metrics);
    const half = Math.floor(size.w / 2);
    const x = Math.max(next, i > 0 ? centres[i - 1]! + gaps[i - 1]! - half : 0);
    nodes[n.id] = { x, y: 1, ...size };
    centres.push(x + half);
    next = x + size.w + 2;
  });

  const top = 1 + Math.max(0, ...Object.values(nodes).map((r) => r.h));
  const centre = (id: string) => centres[index.get(id)!]!;
  const edges: CellLayout['edges'] = {};
  const labels: CellLayout['labels'] = {};
  let y = top + 1;
  for (const e of draft.edges) {
    const [a, b] = [centre(e.from), centre(e.to)];
    const text = e.label ?? '';
    if (a === b) {
      edges[e.id] = [{ x: a, y: y + 1 }, { x: a + SELF_CALL.reach, y: y + 1 }, { x: a + SELF_CALL.reach, y: y + 2 }, { x: a, y: y + 2 }];
      if (text) labels[e.id] = { x: a + SELF_CALL.labelAt, y, text };
      y += SELF_CALL.rows;
      continue;
    }
    edges[e.id] = [{ x: a, y: y + 1 }, { x: b, y: y + 1 }];
    if (text) labels[e.id] = { x: Math.min(a, b) + Math.max(1, Math.floor((Math.abs(b - a) - metrics.width(text)) / 2)), y, text };
    y += MESSAGE_ROWS;
  }

  const lifelines: NonNullable<CellLayout['lifelines']> = {};
  for (const n of draft.nodes) lifelines[n.id] = { x: centre(n.id), top, bottom: y };
  const textEnds = Object.values(labels).map((l) => l.x + metrics.width(l.text) + 2);
  const width = Math.max(...Object.values(nodes).map((r) => r.x + r.w + 2), ...textEnds);
  return { draft, nodes, groups: {}, edges, labels, stages: {}, lifelines, width, height: y + 1 };
}
