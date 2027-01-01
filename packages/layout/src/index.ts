import type { ElkExtendedEdge, ElkNode, ElkPort } from 'elkjs/lib/elk-api';
import { CARD, cardSize, cardVariant, columnCentre, flowDirection, isLaneKind, measureText, RELATION_SYMBOL, relationOf, round, type CardVariant, type DiagramChanges, type DiagramDraft, type DiagramEdge, type DiagramGroup, type Direction, type LaidOutDiagram, type Point, type Rect } from '@stackmap/core';
import { createElk } from './elk';
import { isLarge, LARGE_LAYOUT, reversedEdges, stagePartitions } from './graph';
import { boundsWithLabels, placeLabels } from './labels';
import { layoutLanes } from './lanes';
import { crosses, simplify } from './route';
import { layoutSequence } from './sequence';
import { layoutWaterfall } from './waterfall';

export { isLarge } from './graph';
export { layoutComparison } from './compare';

/** Vertical space reserved at the top of a group for its label. */
export const GROUP_LABEL_BAND = 48;
/** Stage bands (architecture/dataflow phases): the label band and the padding around their nodes. */
export const STAGE_LABEL_BAND = 44;
const STAGE_PAD = 20;
const COMPACT_GAP = { right: 72, max: 168 } as const;
/** Widest layer gap a full-card layout grows to so its labels fit. */
const FULL_GAP_MAX = 280;
const GROUP_LAYER_GAP = 80;
const LAYER_GAP = 'elk.layered.spacing.nodeNodeBetweenLayers';
const EDGE_RUN = 'elk.layered.spacing.edgeNodeBetweenLayers';
const STRAIGHT_RUN = 24;
/** A table that references itself: its loop stands off far enough for the symbols at both ends. */
const RELATION_LOOP = { 'elk.spacing.nodeSelfLoop': '28' };
const GROUP_PREFIX = 'group:';
const shieldWidth = (g: DiagramGroup) => (g.tone === 'security' ? 19 : 0);
/** A group title's width from its frame's left edge, as the viewer draws it: 12.5px medium, 20px in, a shield on a trust boundary. */
const titleWidth = (g: DiagramGroup) => 20 + shieldWidth(g) + Math.ceil(measureText(g.label, 'sans500', 12.5)) + 8;
/** The narrowest frame that keeps its title on one line: the viewer pads it on both sides, less round compact cards. */
const leastFrameWidth = (g: DiagramGroup, compact: boolean) => {
  const [side, size] = compact ? [12, 12] : [20, 12.5];
  return side + shieldWidth(g) + Math.ceil(measureText(g.label, 'sans500', size)) + side;
};

const rootOptions = (direction: Direction, compact: boolean, large: boolean): Record<string, string> => ({
  'elk.algorithm': 'layered',
  'elk.direction': direction,
  'elk.edgeRouting': 'ORTHOGONAL',
  // Cross-group edges must be routed by one layout run, not per container.
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.padding': '[top=40,left=40,bottom=40,right=40]',
  'elk.spacing.nodeNode': '40',
  'elk.spacing.edgeNode': '20',
  // The layer gap must fit an edge label pill, which is far wider than it is tall.
  // Full cards reserve a label pill in every gap; compact layouts start tight and widen for labels (compactLabels).
  'elk.layered.spacing.nodeNodeBetweenLayers': direction === 'RIGHT' ? String(compact ? COMPACT_GAP.right : 120) : '72',
  [EDGE_RUN]: String(STRAIGHT_RUN),
  // Network simplex straightens edges best but dominates the run time on large graphs.
  'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
  // Draft order is the author's intended stacking; ELK otherwise reorders ties freely.
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  ...(large && LARGE_LAYOUT),
  // Absolute coordinates everywhere, so the viewer never walks the hierarchy.
  'org.eclipse.elk.json.shapeCoords': 'ROOT',
  'org.eclipse.elk.json.edgeCoords': 'ROOT',
});

const CANVAS = { width: 1060, aspect: 1.4 } as const;
/**
 * Layout length along the flow (padding included) past which the canvas fits the diagram below ~65% zoom, so the
 * layout is redone with wrapping, which folds that axis: the width left to right, the height top-down. ELK's own wrap
 * decision is scale-free (aspect ratio only) and would also fold a short two-node chain, hence the gate.
 */
const maxUnwrapped = (direction: Direction) => (direction === 'RIGHT' ? 1600 : Math.round(1600 / CANVAS.aspect));
const along = (direction: Direction, size: { width?: number; height?: number }) => (direction === 'RIGHT' ? size.width : size.height) ?? 0;
const FOLD_GAIN = 1.15;
/** How much longer than the way between its two tables a relation may run before a fold isn't worth it. */
const DETOUR = { times: 2.5, allowance: 300 } as const;
/** The zoom at which a layout fits the canvas. */
const fit = (size: { width?: number; height?: number }) => Math.min(CANVAS.width / (size.width || 1), CANVAS.width / CANVAS.aspect / (size.height || 1));

const wrapOptions: Record<string, string> = {
  'elk.layered.wrapping.strategy': 'SINGLE_EDGE',
  'elk.aspectRatio': String(CANVAS.aspect),
  'elk.layered.wrapping.additionalEdgeSpacing': '40',
};

/**
 * The least a layout can measure along the flow: its longest chain of cards, each a layer gap past the one before.
 * Lets a large diagram be known too long without the ELK run that would measure it.
 */
function leastAlong(draft: DiagramDraft, direction: Direction, variant: CardVariant, gap: number, reversed: Set<string>): number {
  const size = new Map(draft.nodes.map((n) => [n.id, along(direction, cardSize(n.card, variant))]));
  const into = new Map<string, string[]>(draft.nodes.map((n) => [n.id, []]));
  for (const e of draft.edges) {
    if (e.from === e.to) continue;
    const [a, b] = reversed.has(e.id) ? [e.to, e.from] : [e.from, e.to];
    into.get(b)!.push(a);
  }
  const reach = new Map<string, number>();
  const end = (id: string): number => {
    if (!reach.has(id)) reach.set(id, Math.max(0, ...into.get(id)!.map((from) => end(from) + gap)) + size.get(id)!);
    return reach.get(id)!;
  };
  return Math.max(...draft.nodes.map((n) => end(n.id))) + 80;
}

/**
 * The port an edge end attaches to. Edges of one style leaving (or entering) a card the same way share one, so a
 * hub's calls leave as a few trunks instead of a ribbon of parallel lines; their labels sit by the cards they name
 * (see placeLabels). Edges of another tone or line style get their own: on a shared trunk colours would hide each
 * other.
 */
function portKey(e: DiagramEdge, node: string, role: 'out' | 'in', flipped: boolean): string {
  return `${node}:${role}:${flipped ? 'flipped' : 'flow'}:${e.tone ?? ''}:${e.kind ?? 'sync'}`;
}

type Relations = DiagramChanges['relations'];

/** Where one end of a relation meets its table: the row (none: the header) and what tells it from others there. */
interface RelationPort {
  key: string;
  row: number;
}
/** Relations meeting a column by the same side share a port when they look alike there: tone and end symbol. */
function relationPort(draft: DiagramDraft, e: DiagramEdge, end: 'from' | 'to', side: PortSide, relations: Relations): RelationPort {
  const column = end === 'from' ? e.fromColumn : e.toColumn;
  const drawn = cardVariant(draft) === 'table' ? draft.nodes.find((n) => n.id === e[end])!.card.columns : undefined;
  const row = drawn?.findIndex((c) => c.name === column) ?? -1;
  // A table that references itself leaves and comes back by one side: on one port, the loop would have no length.
  const loop = e.from === e.to ? end : '';
  return { key: JSON.stringify([e[end], side, row, e.tone ?? '', relationOf(draft, e, relations)[end], loop]), row };
}

type PortSide = 'EAST' | 'WEST' | 'SOUTH' | 'NORTH';
const sideFor = (direction: Direction, role: 'out' | 'in'): PortSide => (direction === 'RIGHT' ? (role === 'out' ? 'EAST' : 'WEST') : role === 'out' ? 'SOUTH' : 'NORTH');

/** Room for the end symbols of two relations that meet one row, and the share of a row its ports may take. */
const ROW_PORT_GAP = 12;
const ROW_PORT_SPAN = 20;
/** Table ports sit on the rows they name, those of one row spread evenly about its middle. */
function placeRowPorts(card: ElkNode, rows: Map<string, number>): void {
  const sharing = new Map<string, ElkPort[]>();
  for (const port of card.ports!) {
    const at = `${port.layoutOptions!['elk.port.side']}:${rows.get(port.id)}`;
    sharing.set(at, [...(sharing.get(at) ?? []), port]);
  }
  for (const ports of sharing.values()) {
    const row = rows.get(ports[0]!.id)!;
    const middle = row < 0 ? CARD.header / 2 : columnCentre(row);
    const gap = Math.min(ROW_PORT_GAP, ROW_PORT_SPAN / (ports.length - 1));
    ports.forEach((port, i) => {
      port.x = port.layoutOptions!['elk.port.side'] === 'EAST' ? card.width! : 0;
      port.y = Math.round(middle + (i - (ports.length - 1) / 2) * gap);
    });
  }
}

/** Wider layer gaps, and the straight run into and out of a card. */
interface Room {
  gap: number;
  run: number;
}

/** `changes`: what a comparison found, where `draft` is both versions in one. */
export async function layoutDiagram(draft: DiagramDraft, changes?: DiagramChanges): Promise<LaidOutDiagram> {
  if (isLaneKind(draft.kind)) return layoutLanes(draft);
  if (draft.kind === 'sequence') return layoutSequence(draft);
  if (draft.kind === 'waterfall') return layoutWaterfall(draft, changes?.nodes);
  const relations = changes?.relations;
  const direction = flowDirection(draft);
  const variant = cardVariant(draft);
  const compact = variant === 'compact';
  const stages = draft.phases?.length ? stagePartitions(draft) : null;
  const large = isLarge(draft);
  const root: ElkNode = { id: 'root', layoutOptions: rootOptions(direction, compact, large), children: [], edges: [] };
  if (draft.kind === 'database') Object.assign(root.layoutOptions!, RELATION_LOOP);
  if (stages) {
    // Stages are ELK partitions: every node of stage i is laid out before (left of / above) stage i+1.
    root.layoutOptions!['elk.partitioning.activate'] = 'true';
    // Room for the stage labels above (RIGHT) or beside (DOWN) the first node row.
    root.layoutOptions!['elk.padding'] = direction === 'RIGHT' ? `[top=${40 + STAGE_LABEL_BAND},left=40,bottom=40,right=40]` : `[top=40,left=${40 + 160},bottom=40,right=40]`;
    // A stage band pads its nodes on both sides of the gap: keep a visible gutter between neighbours.
    root.layoutOptions!['elk.layered.spacing.nodeNodeBetweenLayers'] = String(Math.max(Number(root.layoutOptions!['elk.layered.spacing.nodeNodeBetweenLayers']), 2 * STAGE_PAD + 64));
  }

  const groupNodes = new Map<string, ElkNode>();
  for (const g of draft.groups ?? []) {
    groupNodes.set(g.id, {
      id: `${GROUP_PREFIX}${g.id}`,
      children: [],
      layoutOptions: {
        'elk.padding': `[top=${GROUP_LABEL_BAND},left=24,bottom=24,right=24]`,
        // Spacing doesn't inherit into containers. ELK's 20px layer gap can't fit a label pill plus an
        // arrowhead, and its 10px edge-node gaps route edges flush under cards and turn them right at the arrowhead.
        [LAYER_GAP]: String(GROUP_LAYER_GAP),
        [EDGE_RUN]: String(STRAIGHT_RUN),
        'elk.spacing.edgeNode': '20',
        ...(draft.kind === 'database' && RELATION_LOOP),
      },
    });
  }
  const containerOf = (groupId: string | undefined, owner: string): ElkNode => {
    if (!groupId) return root;
    const g = groupNodes.get(groupId);
    if (!g) throw new Error(`${owner} references unknown group '${groupId}'`);
    return g;
  };

  for (const g of draft.groups ?? []) containerOf(g.parent, `Group '${g.id}'`).children!.push(groupNodes.get(g.id)!);

  const cards = new Map<string, ElkNode>();
  for (const n of draft.nodes) {
    const { width, height } = cardSize(n.card, variant);
    const partition = stages?.get(n.id);
    const card: ElkNode = {
      id: n.id,
      width,
      height,
      // ELK orders and spaces the ports along the side to keep crossings down. Top-down, a short card would sit
      // centred on a taller neighbour's row; aligning tops keeps the row's titles on one line.
      layoutOptions: { 'elk.portConstraints': variant === 'table' ? 'FIXED_POS' : 'FIXED_SIDE', ...(direction === 'DOWN' ? { 'elk.alignment': 'TOP' } : {}), ...(partition === undefined ? {} : { 'elk.partitioning.partition': String(partition) }) },
    };
    cards.set(n.id, card);
    containerOf(n.group, `Node '${n.id}'`).children!.push(card);
  }

  // ELK sizes a container round its children; with none it is a 0×0 node. Give every group room for its title.
  for (const g of draft.groups ?? []) {
    const frame = groupNodes.get(g.id)!;
    const least = leastFrameWidth(g, compact);
    if (!frame.children!.length) Object.assign(frame, { width: titleWidth(g) + 12, height: GROUP_LABEL_BAND + 24 });
    // ELK reads a container's minimum along and across the flow: top-down, its width comes second.
    else Object.assign(frame.layoutOptions!, { 'elk.nodeSize.constraints': 'MINIMUM_SIZE', 'elk.nodeSize.minimum': direction === 'RIGHT' ? `(${least}, 0)` : `(0, ${least})` });
  }

  for (const e of draft.edges) {
    for (const end of [e.from, e.to]) {
      if (!cards.has(end)) throw new Error(`Edge '${e.id}' references unknown node '${end}'`);
    }
  }
  const wire = (reversed: Set<string>) => {
    for (const card of cards.values()) card.ports = [];
    root.edges = [];
    const rows = new Map<string, number>();
    const portOf = (e: DiagramEdge, end: 'from' | 'to', role: 'out' | 'in', flipped: boolean) => {
      const owner = cards.get(e[end])!;
      const side = sideFor(direction, draft.kind === 'database' && e.from === e.to ? 'out' : role);
      const { key, row } = draft.kind === 'database' ? relationPort(draft, e, end, side, relations) : { key: portKey(e, e[end], role, flipped), row: -1 };
      if (!owner.ports!.some((p) => p.id === key)) owner.ports!.push({ id: key, width: 0, height: 0, layoutOptions: { 'elk.port.side': side } });
      rows.set(key, row);
      return key;
    };
    for (const e of draft.edges) {
      const flipped = reversed.has(e.id);
      // Laid out from its target to its source; collect() turns the route back round.
      const [a, b] = flipped ? (['to', 'from'] as const) : (['from', 'to'] as const);
      root.edges.push({ id: e.id, sources: [portOf(e, a, 'out', flipped)], targets: [portOf(e, b, 'in', flipped)] });
    }
    if (variant === 'table') for (const card of cards.values()) placeRowPorts(card, rows);
  };
  let reversed = reversedEdges(draft);
  wire(reversed);

  const { elk, dispose } = createElk(large);
  try {
    const layOut = async (room?: Room) => {
      const graph = structuredClone(root);
      if (room) {
        // The straight run into (and out of) a card becomes long enough to hold a label by the arrowhead.
        const set = (o: Record<string, string>, gap: number) => {
          o[LAYER_GAP] = String(gap);
          o[EDGE_RUN] = String(room.run);
        };
        set(graph.layoutOptions!, room.gap);
        // Groups lay out their own layers, so the wider gap has to reach them too.
        const widen = (c: ElkNode) =>
          c.children?.forEach((k) => {
            if (k.id.startsWith(GROUP_PREFIX)) set(k.layoutOptions!, Math.max(GROUP_LAYER_GAP, room.gap));
            widen(k);
          });
        widen(graph);
      }
      const opts = graph.layoutOptions!;
      const wrapped = () => elk.layout({ ...structuredClone(graph), layoutOptions: { ...opts, ...wrapOptions } });
      const limit = maxUnwrapped(direction);
      // A large diagram already known too long is laid out once, wrapped: the run that would measure it costs as much
      // again, and the flow order isn't needed (no flips).
      if (large && !stages && leastAlong(draft, direction, variant, Number(opts[LAYER_GAP]), reversed) > limit) {
        return { laid: collect(draft, await wrapped(), direction, false, reversed), flat: null };
      }
      const flat = await elk.layout(structuredClone(graph));
      // Wrapping would fold stages back onto each other.
      const folded = along(direction, flat) > limit && !stages ? await wrapped() : null;
      // Folding trades one axis for the other and sends edges back across the diagram: kept only when the diagram
      // then reads clearly larger on the canvas.
      const rows = folded !== null && fit(folded) > FOLD_GAIN * fit(flat) ? collect(draft, folded, direction, false, reversed) : null;
      // `flat` only when it isn't what was collected: the layout before wrapping.
      if (rows && !(draft.kind === 'database' && takesLongDetour(draft, rows))) return { laid: rows, flat };
      return { laid: collect(draft, flat, direction, stages !== null, reversed), flat: null };
    };
    const run = async (room?: Room) => {
      const first = await layOut(room);
      const short = direction === 'DOWN' && !large ? shortOfHeadroom(draft, first.laid) : [];
      if (!short.length) return first;
      for (const { id, by } of short) giveHeadroom(cards.get(id)!, by);
      return layOut(room);
    };
    const first = await run();
    let laid = first.laid;
    // A group that both feeds and is fed by another can only sit on one side of it, so some edge between them runs
    // against the flow: entering its target from the far side, it wraps round the diagram. Lay such an edge out
    // from its target (it then leaves and enters by the facing sides) and redo the layout once.
    // Flow order is read before wrapping, which moves later layers back to the start of a new row.
    const flips = large ? [] : againstFlow(draft, first.flat ? collect(draft, first.flat, direction, false, reversed).nodes : laid.nodes, direction, reversed);
    if (flips.length) {
      reversed = new Set(reversed);
      for (const id of flips) reversed.has(id) ? reversed.delete(id) : reversed.add(id);
      wire(reversed);
      ({ laid } = await run());
    }
    const frames = (l: LaidOutDiagram) => (draft.groups ?? []).map((g) => ({ rect: l.groups[g.id]!, band: GROUP_LABEL_BAND, title: titleWidth(g) }));
    const place = (l: LaidOutDiagram) => placeLabels(draft.edges, l.edges, Object.values(l.nodes), !compact, frames(l), draft.kind === 'database' ? relationSymbols(l) : []);
    let spots = place(laid);
    // A label that found no room to sit widens the layer gaps: compact layouts start tight on purpose, and a full
    // layout's gap can still be narrower than a label beside a branch. Two ways to make room are tried: wider gaps,
    // and wider gaps whose straight runs into and out of cards are themselves long enough to hold the label (left to
    // right a label lies along the run, top-down beside it). The best of the three layouts is kept.
    if (spots.misfit > 0 && !large) {
      const cap = compact ? COMPACT_GAP.max : FULL_GAP_MAX;
      const defaultRun = Number(root.layoutOptions![EDGE_RUN]);
      const current = Number(root.layoutOptions![LAYER_GAP]);
      const gap = Math.min(cap, Math.max(current, spots.misfit + (compact ? 24 : 48)));
      const longRun = Math.min(direction === 'RIGHT' ? spots.misfit + 16 : 40, Math.floor((cap - 24) / 2));
      const tries = [
        { gap, run: defaultRun },
        { gap: Math.max(gap, 2 * longRun + 24), run: longRun },
        // Room the first layout already had (groups aside: they take the gap only on a retry) gives that layout again.
      ].filter((room) => draft.groups?.length || room.gap !== current || room.run !== defaultRun);
      const worse = (a: typeof spots, b: typeof spots) => a.forced - b.forced || a.unseated - b.unseated || a.misfit - b.misfit;
      for (const room of tries) {
        const wider = (await run(room)).laid;
        const retry = place(wider);
        if (worse(retry, spots) < 0) [laid, spots] = [wider, retry];
        if (spots.unseated === 0) break;
      }
    }
    return { ...laid, labels: spots.labels, bounds: boundsWithLabels(laid.bounds, draft.edges, spots.labels) };
  } finally {
    dispose();
  }
}

/** The room ELK keeps over a group for the edges that enter it from above. */
const GROUP_HEADROOM = 5;
/**
 * Top-down, the cards that sit higher than others in their row, and by how much less room they have above them: ELK
 * lowers a row to fit the self-loops over one of its cards, or the edges into a group, but not its tallest cards.
 */
function shortOfHeadroom(draft: DiagramDraft, { nodes, groups, edges }: LaidOutDiagram): { id: string; by: number }[] {
  const loopsOver = (id: string) => Math.max(0, ...draft.edges.filter((e) => e.from === id && e.to === id).map((e) => nodes[id]!.y - Math.min(...edges[e.id]!.map((p) => p.y))));
  const beside = (a: Rect, b: Rect) => a.y < b.y + b.height && b.y < a.y + a.height;
  return draft.nodes.flatMap(({ id, group }) => {
    const card = nodes[id]!;
    const row = draft.nodes.filter((n) => n.group === group && beside(nodes[n.id]!, card));
    if (!row.some((n) => nodes[n.id]!.y > card.y)) return [];
    const besideGroup = draft.groups?.some((g) => g.parent === group && beside(groups[g.id]!, card));
    const by = Math.max(besideGroup ? GROUP_HEADROOM : 0, ...row.map((n) => loopsOver(n.id))) - loopsOver(id);
    return by > 0 ? [{ id, by }] : [];
  });
}

/** ELK's own gap between a card and a label above it. */
const LABEL_GAP = 5;
/** A label over a card has ELK keep room there; it skips one without text. */
function giveHeadroom(card: ElkNode, by: number): void {
  const height = (card.labels?.[0]?.height ?? -LABEL_GAP) + by;
  card.labels = [{ id: `headroom:${card.id}`, text: ' ', width: 1, height, layoutOptions: { 'elk.nodeLabels.placement': 'H_CENTER V_TOP OUTSIDE' } }];
}

/** The boxes of the symbols at both ends of every relation. */
function relationSymbols({ edges }: LaidOutDiagram): Rect[] {
  const { length, half } = RELATION_SYMBOL;
  const at = (end: Point, next: Point): Rect => {
    const [dx, dy] = [Math.sign(next.x - end.x), Math.sign(next.y - end.y)];
    return {
      x: dx ? Math.min(end.x, end.x + dx * length) : end.x - half,
      y: dy ? Math.min(end.y, end.y + dy * length) : end.y - half,
      width: dx ? length : 2 * half,
      height: dy ? length : 2 * half,
    };
  };
  return Object.values(edges).flatMap((route) => [at(route[0]!, route[1]!), at(route.at(-1)!, route.at(-2)!)]);
}

function takesLongDetour(draft: DiagramDraft, { nodes, edges }: LaidOutDiagram): boolean {
  return draft.edges.some((e) => {
    if (e.from === e.to) return false;
    const [a, b] = [nodes[e.from]!, nodes[e.to]!];
    const direct = Math.abs(a.x + a.width / 2 - b.x - b.width / 2) + Math.abs(a.y + a.height / 2 - b.y - b.height / 2);
    const route = edges[e.id]!;
    const length = route.slice(1).reduce((sum, p, i) => sum + Math.abs(p.x - route[i]!.x) + Math.abs(p.y - route[i]!.y), 0);
    return length > DETOUR.times * direct + DETOUR.allowance;
  });
}

/**
 * Edges whose drawing direction disagrees with where their cards ended up: one that is laid out forward but whose
 * target sits wholly before its source along the flow, or one laid out reversed whose target sits wholly after it.
 */
function againstFlow(draft: DiagramDraft, nodes: Record<string, Rect>, direction: Direction, reversed: Set<string>): string[] {
  const span = (r: Rect): [number, number] => (direction === 'RIGHT' ? [r.x, r.x + r.width] : [r.y, r.y + r.height]);
  return draft.edges.flatMap((e) => {
    if (e.from === e.to) return [];
    const [s0, s1] = span(nodes[e.from]!);
    const [t0, t1] = span(nodes[e.to]!);
    const before = t1 <= s0;
    const after = t0 >= s1;
    return (reversed.has(e.id) ? after : before) ? [e.id] : [];
  });
}

function collect(draft: DiagramDraft, result: ElkNode, direction: Direction, staged: boolean, reversed: Set<string>): LaidOutDiagram {
  const nodes: Record<string, Rect> = {};
  const groups: Record<string, Rect> = {};
  const drawn: Record<string, Point[]> = {};
  const visit = (container: ElkNode) => {
    for (const c of container.children ?? []) {
      const rect = { x: round(c.x ?? 0), y: round(c.y ?? 0), width: round(c.width ?? 0), height: round(c.height ?? 0) };
      if (c.id.startsWith(GROUP_PREFIX)) groups[c.id.slice(GROUP_PREFIX.length)] = rect;
      else nodes[c.id] = rect;
      visit(c);
    }
    // ELK may re-home edges into the lowest common ancestor, so collect from every level.
    for (const e of (container.edges ?? []) as ElkExtendedEdge[]) {
      drawn[e.id] = (e.sections ?? []).flatMap((s) => [s.startPoint, ...(s.bendPoints ?? []), s.endPoint]).map((p) => ({ x: round(p.x), y: round(p.y) }));
    }
  };
  visit(result);
  const edges = squared(drawn);
  for (const id of reversed) edges[id]!.reverse();
  // A table's ports stay on the rows they name.
  if (cardVariant(draft) !== 'table') straightenSteps(draft, nodes, edges);

  const bounds = { width: round(result.width ?? 0), height: round(result.height ?? 0) };
  if (!staged) return { draft, nodes, groups, edges, bounds };
  return { draft, nodes, groups, edges, bounds, phases: stageBands(draft, nodes, groups, direction) };
}

/**
 * ELK spreads ports at thirds of a side, so a run meant to be straight can drift by a third of a pixel and render
 * as a soft, slanted hairline. Snap each such run to one whole coordinate (a run continuing a straight one keeps its
 * line), with every run that goes on from it, so edges that share a trunk stay on it, and drop the bends that no
 * longer turn.
 */
export function squared(routes: Record<string, Point[]>): Record<string, Point[]> {
  const points = new Map<string, Point>();
  const shared = (p: Point) => {
    const key = `${p.x},${p.y}`;
    if (!points.has(key)) points.set(key, { ...p });
    return points.get(key)!;
  };
  const drawn = Object.entries(routes).map(([id, pts]) => [id, simplify(pts).map(shared)] as const);
  for (const [across, along] of [['x', 'y'], ['y', 'x']] as const) {
    const runs = drawn.flatMap(([, pts]) => pts.slice(1).map((b, i) => [pts[i]!, b] as const)).filter(([a, b]) => Math.abs(a[across] - b[across]) < 1 && Math.abs(a[along] - b[along]) >= 1);
    const onward = new Map<Point, Point[]>(runs.flat().map((p) => [p, []]));
    for (const [a, b] of runs) {
      onward.get(a)!.push(b);
      onward.get(b)!.push(a);
    }
    for (const [a, b] of runs) {
      if (!onward.has(a)) continue;
      const line = a[across] === b[across] ? a[across] : Math.round((a[across] + b[across]) / 2);
      const queue = [a];
      for (const p of queue) {
        queue.push(...(onward.get(p) ?? []));
        onward.delete(p);
        p[across] = line;
      }
    }
  }
  return Object.fromEntries(drawn.map(([id, pts]) => [id, simplify(pts).map((p) => ({ ...p }))]));
}

const STEP_MAX = 16;
// Clear of a card's rounded corner, and of its other ports.
const SIDE_INSET = 16;
const PORT_GAP = 8;

/**
 * Two facing ports a few pixels out of line come out of ELK as a shallow step, which reads as noise rather than a
 * turn. Draw it as one straight line by sliding an end along its side: the source first, so the arrowhead keeps its
 * place. Only an end no other edge shares moves (a trunk stays whole), and only where the line meets no card and
 * runs along no other route.
 */
function straightenSteps(draft: DiagramDraft, nodes: Record<string, Rect>, edges: Record<string, Point[]>): void {
  const near = (p: Point, q: Point, d: number) => Math.abs(p.x - q.x) < d && Math.abs(p.y - q.y) < d;
  const ends = () => Object.entries(edges).flatMap(([id, pts]) => [pts[0]!, pts.at(-1)!].map((p) => ({ id, p })));
  let straightened = false;
  for (const e of draft.edges) {
    const pts = edges[e.id];
    if (e.from === e.to || pts?.length !== 4) continue;
    const [a, b, c, d] = pts as [Point, Point, Point, Point];
    const [run, across, size] = a.x === b.x ? (['y', 'x', 'width'] as const) : (['x', 'y', 'height'] as const);
    const step = Math.abs(c[across] - b[across]);
    // A Z, not a U: both ends run the same way, so the straight line still leaves and enters by the same sides.
    const z = Math.sign(b[run] - a[run]) === Math.sign(d[run] - c[run]);
    if (!z || step === 0 || step >= STEP_MAX) continue;
    for (const [end, card, other] of [
      [a, nodes[e.from]!, d],
      [d, nodes[e.to]!, a],
    ] as const) {
      const moved = { ...end, [across]: other[across] };
      const at = moved[across];
      if (at - card[across] < SIDE_INSET || at - card[across] > card[size] - SIDE_INSET) continue;
      const rest = ends().filter((n) => n.id !== e.id);
      if (rest.some((n) => near(n.p, end, 0.5) || near(n.p, moved, PORT_GAP))) continue;
      const [lo, hi] = [Math.min(moved[run], other[run]), Math.max(moved[run], other[run])];
      const meetsCard = Object.entries(nodes).some(([id, r]) => id !== e.from && id !== e.to && crosses(moved, other, r));
      const runsAlong = Object.entries(edges).some(
        ([id, q]) =>
          id !== e.id &&
          q.slice(1).some((v, i) => {
            const u = q[i]!;
            return u[across] === at && v[across] === at && Math.min(u[run], v[run]) < hi && lo < Math.max(u[run], v[run]);
          }),
      );
      if (meetsCard || runsAlong) continue;
      edges[e.id] = end === a ? [moved, d] : [a, moved];
      straightened = true;
      break;
    }
  }
  // The end that moved may have been in the way of an edge already looked at.
  if (straightened) straightenSteps(draft, nodes, edges);
}

/** Each group's cards, those of the groups nested in it included. */
function groupMembers(draft: DiagramDraft): Map<string, string[]> {
  const parent = new Map((draft.groups ?? []).map((g) => [g.id, g.parent]));
  const out = new Map<string, string[]>((draft.groups ?? []).map((g) => [g.id, []]));
  for (const n of draft.nodes) {
    // The step count guards against a draft whose groups name each other as parent.
    for (let g = n.group, steps = 0; g !== undefined && out.has(g) && steps <= parent.size; g = parent.get(g), steps++) out.get(g)!.push(n.id);
  }
  return out;
}

/**
 * One band per stage: its nodes' extent along the flow, the whole diagram across it, plus the label band. Group
 * frames count: across the flow all of them (a frame's title would otherwise sit under the stage labels), and along
 * it the frames of groups whose cards are all in the stage.
 */
function stageBands(draft: DiagramDraft, nodes: Record<string, Rect>, groups: Record<string, Rect>, direction: Direction): Record<string, Rect> {
  const out: Record<string, Rect> = {};
  const all = [...Object.values(nodes), ...Object.values(groups)];
  const members = [...groupMembers(draft)];
  const top = Math.min(...all.map((r) => r.y));
  const bottom = Math.max(...all.map((r) => r.y + r.height));
  const left = Math.min(...all.map((r) => r.x));
  const right = Math.max(...all.map((r) => r.x + r.width));
  for (const p of draft.phases ?? []) {
    const cards = p.nodes!.map((id) => nodes[id]!);
    const own = new Set(p.nodes);
    const frames = members.flatMap(([id, ns]) => (ns.length && ns.every((n) => own.has(n)) && groups[id] ? [groups[id]] : []));
    const inside = [...cards, ...frames];
    if (direction === 'RIGHT') {
      const x = Math.min(...inside.map((r) => r.x)) - STAGE_PAD;
      const x2 = Math.max(...inside.map((r) => r.x + r.width)) + STAGE_PAD;
      out[p.id] = { x: round(x), y: round(top - STAGE_PAD - STAGE_LABEL_BAND), width: round(x2 - x), height: round(bottom - top + 2 * STAGE_PAD + STAGE_LABEL_BAND) };
    } else {
      const y = Math.min(...inside.map((r) => r.y)) - STAGE_PAD;
      const y2 = Math.max(...inside.map((r) => r.y + r.height)) + STAGE_PAD;
      out[p.id] = { x: round(left - STAGE_PAD - 160), y: round(y), width: round(right - left + 2 * STAGE_PAD + 160), height: round(y2 - y) };
    }
  }
  return out;
}
