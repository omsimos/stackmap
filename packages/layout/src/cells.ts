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
const GROUP = 'group:';

export function cardCells(node: DiagramNode, metrics: TextMetrics): { w: number; h: number } {
  const { title, subtitle } = node.card;
  const widest = Math.max(metrics.width(title) + 4, metrics.width(subtitle ?? '') + 4, metrics.width(node.type) + 6);
  return { w: Math.min(CARD.max, Math.max(CARD.min, widest)), h: subtitle ? 4 : 3 };
}

export async function layoutCells(draft: DiagramDraft, metrics: TextMetrics): Promise<CellLayout> {
  if (isLaneKind(draft.kind)) throw new Error(`layoutCells: ${draft.kind} diagrams are not supported`);
  if (draft.kind === 'sequence') throw new Error('layoutCells: sequence diagrams are not implemented yet');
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
      const [x, y] = [Math.round(child.x!), Math.round(child.y!)];
      const rect = { x, y, w: Math.round(child.x! + child.width!) - x, h: Math.round(child.y! + child.height!) - y };
      if (child.id.startsWith(GROUP)) groups[child.id.slice(GROUP.length)] = rect;
      else nodes[child.id] = { x: rect.x - 1, y: rect.y - 1, w: rect.w + 2, h: rect.h + 2 };
      visit(child);
    }
    for (const e of (c.edges ?? []) as ElkExtendedEdge[]) {
      routes.set(e.id, (e.sections ?? []).flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]));
    }
  };
  visit(out);

  const edges: CellLayout['edges'] = {};
  const labels: CellLayout['labels'] = {};
  for (const e of draft.edges) {
    const pts = cellRoute(routes.get(e.id) ?? [], reversed.has(e.id), nodes[e.from]!, nodes[e.to]!);
    edges[e.id] = pts;
    const placed = e.label ? placeLabel(pts, e.label, metrics, Object.values(nodes)) : null;
    if (placed) labels[e.id] = placed;
  }

  const stageTitles = titleStages(draft, stages, nodes, right, metrics);

  // A label beside a vertical run may reach past ELK's bounds.
  const textEnds = [...Object.values(labels), ...Object.values(stageTitles)].map((l) => l.x + metrics.width(l.text) + 2);
  const width = Math.max(Math.round(out.width!) + 1, ...textEnds);
  return { draft, width, height: Math.round(out.height!) + 1, nodes, groups, edges, labels, stages: stageTitles };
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

/** ELK's route in cells, drawn from `from` to `to`, its ends moved from ELK's interior-sized nodes onto the cards. */
function cellRoute(elkPoints: ElkPoint[], flipped: boolean, from: CellRect, to: CellRect): CellPoint[] {
  const pts = simplify(elkPoints.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })));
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

/**
 * On the longest horizontal run, centred and inline; else beside the longest vertical run, on the row nearest its
 * middle where the label fits before the next card (or has the most room, truncated to it).
 */
function placeLabel(pts: CellPoint[], label: string, metrics: TextMetrics, cards: CellRect[]): CellLabel | null {
  const runs = pts.slice(0, -1).map((a, i) => ({ a, b: pts[i + 1]!, len: Math.abs(pts[i + 1]!.x - a.x) + Math.abs(pts[i + 1]!.y - a.y) }));
  const longest = (rs: typeof runs) => rs.reduce<(typeof runs)[number] | undefined>((best, r) => (!best || r.len > best.len ? r : best), undefined);
  const flat = longest(runs.filter((r) => r.a.y === r.b.y));
  if (flat && flat.len >= Math.min(metrics.width(label), 6) + 2 * LABEL_MARGIN) {
    const text = metrics.truncate(label, flat.len - 2 * LABEL_MARGIN);
    const x0 = Math.min(flat.a.x, flat.b.x);
    return { x: x0 + Math.floor((flat.len - metrics.width(text)) / 2), y: flat.a.y, text };
  }
  const tall = longest(runs.filter((r) => r.a.x === r.b.x));
  if (!tall) return null;
  const x = tall.a.x + 2;
  // Columns from x to just before the first card the pill (a cell either side of the text) would touch on row y.
  const room = (y: number) => Math.min(Infinity, ...cards.filter((c) => y >= c.y && y < c.y + c.h && c.x + c.w > x - 1).map((c) => c.x)) - x - 1;
  const [top, bottom] = [Math.min(tall.a.y, tall.b.y), Math.max(tall.a.y, tall.b.y)];
  const mid = Math.round((top + bottom) / 2);
  const rows = Array.from({ length: bottom - top + 1 }, (_, i) => top + i).sort((p, q) => Math.abs(p - mid) - Math.abs(q - mid) || p - q);
  const y = rows.find((r) => room(r) >= metrics.width(label)) ?? rows.reduce((best, r) => (room(r) > room(best) ? r : best));
  const columns = room(y);
  if (columns < 1) return null;
  return { x, y, text: columns >= metrics.width(label) ? label : metrics.truncate(label, columns) };
}
