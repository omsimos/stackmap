import { round, type Point, type Rect } from '@stackmap/core';

// Orthogonal connector routing for the lane layouts, where ELK doesn't place the nodes. A sparse visibility
// grid (the caller's channel lines plus every node's centre and port stubs), A* over (point, heading) with a
// bend cost, then nudging so unrelated edges sharing a channel run side by side instead of on top of each other.

export type Side = 'left' | 'right' | 'top' | 'bottom';
export interface PortChoice {
  side: Side;
  /** added to the route's cost when this side is used */
  cost: number;
}
export interface RouteRequest {
  id: string;
  from: string;
  to: string;
  /** edges of different tones don't share a port: a trunk would hide which colour goes where */
  tone?: string;
  sources: PortChoice[];
  targets: PortChoice[];
}

/** Distance from a card edge to the first bend: arrowheads and handle dots need a straight run. */
export const STUB = 20;
/** Clearance kept between a route and any card. */
const MARGIN = 12;
const BEND = 48;
/** Extra cost per px for running along a channel another, unrelated edge already uses. */
const SHARED = 1.5;
/**
 * Cost of what a drawing must not show. It outweighs any detour, so an edge does so only where every way there is does
 * too: in a diagram that crowded it is still drawn.
 */
const BARRED = 3000;
const TRACK = 8;
/** Cost of a side the request didn't ask for: a last resort, so every edge gets an orthogonal route. */
const ANY_SIDE = 400;
/** Cost of what a drawing must not claim: a two-way arrow, or a line between two cards that share no edge. */
const MISLEADING = 5000;
const SIDES: Side[] = ['right', 'bottom', 'left', 'top'];
/** Shortest straight run a nudge may leave at a port (arrowhead + gap). */
const MIN_RUN = 12;
/** How far past its stub a port keeps other edges off its line. */
const PORT_CLEAR = 12;
/** Closest a nudged run comes to a card, or a stretched port run to another edge on its line. */
const NUDGE_CLEAR = 4;
/** Rounds of nudging: moves seldom disturb each other more than once. */
const SWEEPS = 4;

type Dir = 0 | 1 | 2 | 3; // right, down, left, up
const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];
const SIDE_DIR: Record<Side, Dir> = { right: 0, bottom: 1, left: 2, top: 3 };

/** Port slots per side: the midpoint, then one either side, so edges of different tones leave separately. */
const SLOTS = [0, -1, 1, -2, 2] as const;
type Slot = (typeof SLOTS)[number];
// ±2 slots stay on the card: 2 × 28 < 176 / 2, and 2 × 12 < 60 / 2.
const SLOT_GAP = { horizontal: 28, vertical: 12 };
/** Cost of an off-centre slot (per step out): used only when the midpoint is taken by an edge that can't share it. */
const SLOT_COST = 24;

export function portPoint(r: Rect, side: Side, slot: Slot = 0): Point {
  const along = slot * (side === 'top' || side === 'bottom' ? SLOT_GAP.horizontal : SLOT_GAP.vertical);
  switch (side) {
    case 'left':
      return { x: r.x, y: r.y + r.height / 2 + along };
    case 'right':
      return { x: r.x + r.width, y: r.y + r.height / 2 + along };
    case 'top':
      return { x: r.x + r.width / 2 + along, y: r.y };
    case 'bottom':
      return { x: r.x + r.width / 2 + along, y: r.y + r.height };
  }
}
const stubPoint = (r: Rect, side: Side, slot: Slot): Point => {
  const p = portPoint(r, side, slot);
  const d = SIDE_DIR[side];
  return { x: p.x + DX[d]! * STUB, y: p.y + DY[d]! * STUB };
};

const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });
/** Whether an axis-aligned segment passes through the rectangle's interior. */
export function crosses(a: Point, b: Point, r: Rect): boolean {
  const x0 = Math.min(a.x, b.x);
  const x1 = Math.max(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const y1 = Math.max(a.y, b.y);
  return x1 > r.x && x0 < r.x + r.width && y1 > r.y && y0 < r.y + r.height;
}

class Heap {
  private items: [number, number][] = [];
  get size() {
    return this.items.length;
  }
  push(cost: number, state: number) {
    const a = this.items;
    a.push([cost, state]);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (a[p]![0] <= a[i]![0]) break;
      [a[p], a[i]] = [a[i]!, a[p]!];
      i = p;
    }
  }
  pop(): [number, number] {
    const a = this.items;
    const top = a[0]!;
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && a[l]![0] < a[m]![0]) m = l;
        if (r < a.length && a[r]![0] < a[m]![0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i]!, a[m]!];
        i = m;
      }
    }
    return top;
  }
}

interface Grid {
  pts: Point[];
  /** neighbour point index per direction, -1 when blocked */
  next: Int32Array;
  /** search scratch, reused across searches: a state's dist/prev are valid when its stamp is the current search's */
  dist: Float64Array;
  prev: Int32Array;
  stamp: Int32Array;
  generation: number;
}

function buildGrid(xs: number[], ys: number[], blocked: Rect[]): Grid {
  const X = [...new Set(xs.map(round))].sort((a, b) => a - b);
  const Y = [...new Set(ys.map(round))].sort((a, b) => a - b);
  // Per row and per column, only the obstacles that line crosses: keeps the build near-linear in grid size.
  const rowHits = Y.map((y) => blocked.filter((r) => y > r.y && y < r.y + r.height));
  const colHits = X.map((x) => blocked.filter((r) => x > r.x && x < r.x + r.width));
  const pts: Point[] = [];
  const index = new Int32Array(X.length * Y.length).fill(-1);
  for (let j = 0; j < Y.length; j++) {
    const hits = rowHits[j]!;
    for (let i = 0; i < X.length; i++) {
      const x = X[i]!;
      if (hits.some((r) => x > r.x && x < r.x + r.width)) continue;
      index[j * X.length + i] = pts.length;
      pts.push({ x, y: Y[j]! });
    }
  }
  const next = new Int32Array(pts.length * 4).fill(-1);
  const link = (a: number, b: number, dir: Dir, along: Rect[]) => {
    const [p, q] = [pts[a]!, pts[b]!];
    if (along.some((r) => crosses(p, q, r))) return;
    next[a * 4 + dir] = b;
    next[b * 4 + ((dir + 2) % 4)] = a;
  };
  for (let j = 0; j < Y.length; j++) {
    let prev = -1;
    for (let i = 0; i < X.length; i++) {
      const k = index[j * X.length + i]!;
      if (k < 0) {
        prev = -1;
        continue;
      }
      if (prev >= 0) link(prev, k, 0, rowHits[j]!);
      prev = k;
    }
  }
  for (let i = 0; i < X.length; i++) {
    let prev = -1;
    for (let j = 0; j < Y.length; j++) {
      const k = index[j * X.length + i]!;
      if (k < 0) {
        prev = -1;
        continue;
      }
      if (prev >= 0) link(prev, k, 1, colHits[i]!);
      prev = k;
    }
  }
  const states = pts.length * 4;
  return { pts, next, dist: new Float64Array(states), prev: new Int32Array(states), stamp: new Int32Array(states), generation: 0 };
}

interface Used {
  from: string;
  to: string;
}
/** A stretch of a line, along it. */
interface Span {
  lo: number;
  hi: number;
}
/** The line an axis-aligned run lies on (`x…` for a vertical one, `y…` for a horizontal one), and its stretch along it. */
function spanOf(p: Point, q: Point): Span & { line: string } {
  const vertical = p.x === q.x;
  const [a, b] = vertical ? [p.y, q.y] : [p.x, q.x];
  return { line: vertical ? `x${round(p.x)}` : `y${round(p.y)}`, lo: Math.min(a, b), hi: Math.max(a, b) };
}
/** Numeric key of an undirected grid step (point indexes stay far below 2^26). */
const stepKey = (a: number, b: number) => (a < b ? a * 67108864 + b : b * 67108864 + a);
/** Cost of touching a point another, unrelated edge already runs through (a crossing or a merge). */
const CROSS = 40;
/** How far past its two cards a route's first search looks. */
const REGION = 360;

interface Port {
  side: Side;
  slot: Slot;
  cost: number;
}
/** A port with the grid point its stub ends at. */
interface Stub extends Port {
  k: number;
}
interface Path {
  points: number[];
  src: Port;
  dst: Port;
  cost: number;
}

/**
 * Routes every request around `nodes` (and extra `obstacles`, e.g. labels), using `xs`/`ys` as channel lines.
 * `ruled` are the horizontal lines the diagram draws itself, which routes keep off.
 * Returns each edge's polyline from port to port, first point on the source card, last on the target card.
 */
export function routeEdges(
  nodes: Record<string, Rect>,
  requests: RouteRequest[],
  channels: { xs: number[]; ys: number[]; ruled?: number[] },
  obstacles: Rect[] = [],
): Record<string, Point[]> {
  const xs = [...channels.xs];
  const ys = [...channels.ys];
  for (const r of Object.values(nodes)) {
    for (const slot of SLOTS) {
      const top = stubPoint(r, 'top', slot);
      const left = stubPoint(r, 'left', slot);
      xs.push(top.x);
      ys.push(left.y);
    }
    xs.push(r.x - STUB, r.x + r.width + STUB);
    ys.push(r.y - STUB, r.y + r.height + STUB);
  }
  const blocked = [...Object.values(nodes).map((r) => inflate(r, MARGIN)), ...obstacles];
  const grid = buildGrid(xs, ys, blocked);
  const ruled = new Set((channels.ruled ?? []).map(round));
  const at = new Map(grid.pts.map((p, i) => [`${p.x},${p.y}`, i]));
  const find = (p: Point) => at.get(`${round(p.x)},${round(p.y)}`);
  const usedSteps = new Map<number, Used[]>();
  const usedPoints = new Map<number, Used[]>();
  const out: Record<string, Point[]> = {};
  // Per line: the stretch each claimed port keeps clear, and the stretches routes run along.
  const portLines = new Map<string, (Span & { node: string; role: 'in' | 'out' })[]>();
  const runLines = new Map<string, (Span & Used)[]>();
  /** A port's run, and PORT_CLEAR past its stub, as a stretch of its line. */
  const portSpan = (r: Rect, side: Side, slot: Slot) => {
    const [p, q] = [portPoint(r, side, slot), stubPoint(r, side, slot)];
    const d = SIDE_DIR[side];
    return spanOf(p, { x: q.x + DX[d]! * PORT_CLEAR, y: q.y + DY[d]! * PORT_CLEAR });
  };

  // Who uses each port slot: edges may share one only in the same direction and tone (a trunk).
  // Two edges between the same two cards never share one (they would draw as one line with two labels).
  const slotUse = new Map<string, { role: 'in' | 'out'; tones: Set<string>; pairs: Set<string> }>();
  const ports = (choices: PortChoice[], node: string, role: 'in' | 'out', tone: string, pair: string): Port[] => {
    const listed = new Map(choices.map((c) => [c.side, c.cost]));
    return SIDES.flatMap((side) =>
      SLOTS.map((slot) => {
        const use = slotUse.get(`${node}:${side}:${slot}`);
        const clash = !use ? 0 : use.role !== role ? MISLEADING : use.pairs.has(pair) || !use.tones.has(tone) ? BARRED : 0;
        const span = portSpan(nodes[node]!, side, slot);
        // End to end on one line, two edges would draw as one between cards that share no edge.
        const facing = runLines.get(span.line)?.some((u) => (role === 'out' ? u.from : u.to) !== node && span.lo < u.hi && u.lo < span.hi) ? MISLEADING : 0;
        return { side, slot, cost: (listed.get(side) ?? ANY_SIDE) + Math.abs(slot) * SLOT_COST + clash + facing };
      }),
    );
  };
  const claim = (node: string, port: { side: Side; slot: Slot }, role: 'in' | 'out', tone: string, pair: string) => {
    const key = `${node}:${port.side}:${port.slot}`;
    const use = slotUse.get(key) ?? { role, tones: new Set<string>(), pairs: new Set<string>() };
    use.tones.add(tone);
    use.pairs.add(pair);
    slotUse.set(key, use);
    const { line, lo, hi } = portSpan(nodes[node]!, port.side, port.slot);
    portLines.set(line, [...(portLines.get(line) ?? []), { lo, hi, node, role }]);
  };

  for (const req of requests) {
    const src = nodes[req.from]!;
    const dst = nodes[req.to]!;
    const tone = req.tone ?? '';
    const pair = `${req.from}>${req.to}`;
    const stubs = (card: Rect, list: Port[]) =>
      list.flatMap((c): Stub[] => {
        const k = find(stubPoint(card, c.side, c.slot));
        return k === undefined ? [] : [{ ...c, k }];
      });
    const starts = stubs(src, ports(req.sources, req.from, 'out', tone, pair));
    const goals = stubs(dst, ports(req.targets, req.to, 'in', tone, pair));
    // Fan-out from one card and fan-in to one card share a trunk on purpose; only unrelated edges pay.
    const unrelated = (list: Used[] | undefined) => !!list?.some((u) => u.from !== req.from && u.to !== req.to);
    // Edges that may use a port themselves (out of the same card, or into it) run along its line freely.
    const facing = (a: number, b: number) => {
      const { line, lo, hi } = spanOf(grid.pts[a]!, grid.pts[b]!);
      return portLines.get(line)?.some((u) => (u.role === 'out' ? req.from : req.to) !== u.node && lo < u.hi && u.lo < hi) ? MISLEADING : 0;
    };
    // Along a line the diagram rules itself (a lane's edge) the edge would read as part of it.
    const onRule = (a: number, b: number) => grid.pts[a]!.y === grid.pts[b]!.y && ruled.has(grid.pts[a]!.y);
    const extra = (a: number, b: number, len: number) =>
      (unrelated(usedSteps.get(stepKey(a, b))) ? SHARED * len : 0) + (unrelated(usedPoints.get(b)) ? CROSS : 0) + facing(a, b) + (onRule(a, b) ? BARRED : 0);
    // Search near the two cards first (most routes stay local); only a route that needs more room gets the grid.
    const box = { x0: Math.min(src.x, dst.x) - REGION, y0: Math.min(src.y, dst.y) - REGION, x1: Math.max(src.x + src.width, dst.x + dst.width) + REGION, y1: Math.max(src.y + src.height, dst.y + dst.height) + REGION };
    const route = req.from === req.to ? roundACorner : search;
    const path = route(grid, starts, goals, extra, box) ?? route(grid, starts, goals, extra);
    if (!path) {
      // Boxed in (every stub blocked): out of the right side, into the left, square at both ends. It may cross a
      // card, but it is never diagonal and never meets a card along its side.
      const a = portPoint(src, 'right');
      const b = portPoint(dst, 'left');
      out[req.id] = [a, { x: a.x + STUB, y: a.y }, { x: a.x + STUB, y: b.y }, { x: b.x - STUB, y: b.y }, b];
      continue;
    }
    const { points: gridPath, src: from, dst: to } = path;
    claim(req.from, from, 'out', tone, pair);
    claim(req.to, to, 'in', tone, pair);
    const me = { from: req.from, to: req.to };
    gridPath.forEach((k, i) => {
      usedPoints.set(k, [...(usedPoints.get(k) ?? []), me]);
      if (!i) return;
      usedSteps.set(stepKey(gridPath[i - 1]!, k), [...(usedSteps.get(stepKey(gridPath[i - 1]!, k)) ?? []), me]);
      const { line, lo, hi } = spanOf(grid.pts[gridPath[i - 1]!]!, grid.pts[k]!);
      runLines.set(line, [...(runLines.get(line) ?? []), { lo, hi, ...me }]);
    });
    out[req.id] = [portPoint(src, from.side, from.slot), ...gridPath.map((k) => grid.pts[k]!), portPoint(dst, to.side, to.slot)];
    // The whole straight run at each end stays on its port (a nudge never moves it), so it keeps its line as the
    // port itself does.
    for (const [node, role, pts] of [
      [req.from, 'out', out[req.id]!],
      [req.to, 'in', [...out[req.id]!].reverse()],
    ] as const) {
      const vertical = pts[0]!.x === pts[1]!.x;
      let end = 1;
      while (end + 1 < pts.length && (vertical ? pts[end + 1]!.x === pts[0]!.x : pts[end + 1]!.y === pts[0]!.y)) end++;
      const { line, lo, hi } = spanOf(pts[0]!, pts[end]!);
      portLines.set(line, [...(portLines.get(line) ?? []), { lo, hi, node, role }]);
    }
  }
  return out;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** The cheapest route of a self-loop, which comes back in by another side of its card than the one it left by. */
const roundACorner = (grid: Grid, starts: Stub[], goals: Stub[], extra: (a: number, b: number, len: number) => number, box?: Box) =>
  SIDES.reduce<Path | null>((best, side) => search(grid, starts.filter((c) => c.side === side), goals.filter((c) => c.side !== side), extra, box, best?.cost) ?? best, null);

/** The cheapest route from a start to a goal, inside the box if one is given; none if it would cost `limit` or more. */
function search(
  grid: Grid,
  starts: Stub[],
  goals: Stub[],
  extra: (a: number, b: number, len: number) => number,
  box?: Box,
  limit = Infinity,
): Path | null {
  if (!starts.length || !goals.length) return null;
  const goalsAt = new Map<number, Port[]>();
  for (const c of goals) goalsAt.set(c.k, [...(goalsAt.get(c.k) ?? []), c]);
  const gen = ++grid.generation;
  const { stamp } = grid;
  const distOf = (st: number) => (stamp[st] === gen ? grid.dist[st]! : Infinity);
  const set = (st: number, d: number, from: number) => {
    stamp[st] = gen;
    grid.dist[st] = d;
    grid.prev[st] = from;
  };
  const srcOf = new Map<number, Port>();
  const heap = new Heap();
  const goalPts = [...goalsAt.keys()].map((k) => grid.pts[k]!);
  const h = (k: number) => {
    const p = grid.pts[k]!;
    let best = Infinity;
    for (const g of goalPts) best = Math.min(best, Math.abs(g.x - p.x) + Math.abs(g.y - p.y));
    return best;
  };
  for (const s of starts) {
    const state = s.k * 4 + SIDE_DIR[s.side];
    if (s.cost < distOf(state)) {
      set(state, s.cost, -1);
      srcOf.set(state, s);
      heap.push(s.cost + h(s.k), state);
    }
  }
  let best: { state: number; cost: number; port: Port } | null = null;
  while (heap.size) {
    const [f, state] = heap.pop();
    if (f >= (best?.cost ?? limit)) break;
    const k = state >> 2;
    const dir = (state & 3) as Dir;
    const g = distOf(state);
    if (f - h(k) > g + 1e-6) continue;
    for (const c of goalsAt.get(k) ?? []) {
      // Arriving heading into the card costs nothing; any other heading needs one more bend.
      const into = (SIDE_DIR[c.side] + 2) % 4;
      const total = g + c.cost + (dir === into ? 0 : BEND);
      if (total < (best?.cost ?? limit)) best = { state, cost: total, port: c };
    }
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      if (d === (dir + 2) % 4) continue; // no U-turns in place
      const m = grid.next[k * 4 + d]!;
      if (m < 0) continue;
      const a = grid.pts[k]!;
      const b = grid.pts[m]!;
      if (box && (b.x < box.x0 || b.x > box.x1 || b.y < box.y0 || b.y > box.y1)) continue;
      const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      const cost = g + len + extra(k, m, len) + (d === dir ? 0 : BEND);
      const next = m * 4 + d;
      if (cost < distOf(next) - 1e-9) {
        set(next, cost, state);
        heap.push(cost + h(m), next);
      }
    }
  }
  if (!best) return null;
  const points: number[] = [];
  let s = best.state;
  let first = s;
  while (s >= 0) {
    points.push(s >> 2);
    first = s;
    s = grid.prev[s]!;
  }
  points.reverse();
  return { points, src: srcOf.get(first)!, dst: best.port, cost: best.cost };
}

/** Drops repeated points and the middle of straight runs. */
export function simplify(points: Point[]): Point[] {
  const pts = points.filter((p, i) => i === 0 || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);
  return pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const a = pts[i - 1]!;
    const b = pts[i + 1]!;
    return !((a.x === p.x && p.x === b.x) || (a.y === p.y && p.y === b.y));
  });
}

type Ends = Record<string, { from: string; to: string }>;
interface Seg {
  edge: string;
  i: number;
  /** the fixed coordinate: x for a vertical segment, y for a horizontal one */
  at: number;
  lo: number;
  hi: number;
}
type Axis = 'x' | 'y';
/** The runs of a route on lines of one fixed coordinate, those on its ports included. */
const runsAcross = (edge: string, pts: Point[], axis: Axis): Seg[] =>
  pts.slice(1).flatMap((b, i) => {
    const [a, along] = [pts[i]!, axis === 'x' ? ('y' as const) : ('x' as const)];
    return a[axis] === b[axis] ? [{ edge, i, at: a[axis], lo: Math.min(a[along], b[along]), hi: Math.max(a[along], b[along]) }] : [];
  });
/** Two edges may lie on one line only as a trunk: out of one card to two others, or into one card from two others. */
const mayShare = (a: { from: string; to: string }, b: { from: string; to: string }) => (a.from === b.from) !== (a.to === b.to);

/**
 * Spreads unrelated edges that run along the same line over parallel tracks, TRACK px apart, or half that where the
 * channel is too narrow. Segments of edges that share a source or a target stay merged (a trunk). Segments on a port
 * never move, and a move never shortens a port's straight run below MIN_RUN, so edges still meet their cards square.
 * A segment takes the nearest track no other edge runs along that keeps it and the runs it stretches off the `cards`
 * and the `obstacles`, its port runs off other edges' lines, and a horizontal run off the `ruled` lines the diagram
 * draws itself; with none, it stays where it was routed.
 */
export function nudge(routes: Record<string, Point[]>, ends: Ends, cards: Rect[] = [], ruled: number[] = [], obstacles: Rect[] = []): Record<string, Point[]> {
  const out: Record<string, Point[]> = Object.fromEntries(Object.entries(routes).map(([k, v]) => [k, simplify(v).map((p) => ({ ...p }))]));
  // A move stretches the runs either side of it, which can put one of those on another edge's line.
  for (let sweep = 0, moved = true; moved && sweep < SWEEPS; sweep++) {
    moved = false;
    for (const axis of ['x', 'y'] as const) {
      const runs = Object.entries(out).flatMap(([edge, pts]) => runsAcross(edge, pts, axis));
      const inner = runs.filter((r) => r.i > 0 && r.i + 1 < out[r.edge]!.length - 1);
      // The first run on a line keeps it: the first time round, those still to come don't count.
      const waiting = new Set(sweep ? [] : inner);
      for (const seg of inner) {
        waiting.delete(seg);
        const beside = runs.filter((o) => o.edge !== seg.edge && Math.min(o.hi, seg.hi) - Math.max(o.lo, seg.lo) > 0.5 && !mayShare(ends[o.edge]!, ends[seg.edge]!));
        const taken = beside.filter((o) => o.at !== seg.at || !waiting.has(o)).map((o) => o.at);
        const isFree = (at: number) => !taken.some((t) => Math.abs(t - at) < 0.5);
        if (isFree(seg.at)) continue;
        const track = tracks(taken.length).find((off) => isFree(seg.at + off) && !(axis === 'y' && ruled.some((y) => Math.abs(seg.at + off - y) < 0.5)) && fits(out, ends, cards, obstacles, seg, axis, off));
        if (track === undefined) continue;
        const pts = out[seg.edge]!;
        seg.at = round(seg.at + track);
        pts[seg.i]![axis] = pts[seg.i + 1]![axis] = seg.at;
        moved = true;
      }
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, simplify(v)]));
}
/** Offsets to try, nearest first: whole tracks either side, then the half tracks between them. */
const tracks = (count: number) => [0, TRACK / 2].flatMap((start) => Array.from({ length: count + 4 }, (_, n) => n * TRACK + start).flatMap((d) => (d ? [d, -d] : [])));

/**
 * Whether a segment can move `off` along `axis`: the moved run stays on the canvas and keeps NUDGE_CLEAR off every
 * card, it and the runs either side of it (which stretch or shrink with it) cross no card or obstacle, and a port run
 * keeps MIN_RUN on its own side of its card and never stretches onto a line some other card's edge runs along.
 */
function fits(routes: Record<string, Point[]>, ends: Ends, cards: Rect[], obstacles: Rect[], seg: Seg, axis: Axis, off: number): boolean {
  const pts = routes[seg.edge]!;
  const [i, j] = [seg.i, seg.i + 1];
  const [a, b] = [i, j].map((k) => ({ ...pts[k]!, [axis]: round(seg.at + off) })) as [Point, Point];
  if (a[axis] < 0) return false;
  if ([...cards.map((r) => inflate(r, NUDGE_CLEAR)), ...obstacles].some((r) => crosses(a, b, r))) return false;
  for (const [port, moved, at, role] of [
    [pts[i - 1]!, a, i === 1, 'out'],
    [pts[j + 1]!, b, j === pts.length - 2, 'in'],
  ] as const) {
    if ([...cards, ...obstacles].some((r) => crosses(port, moved, r))) return false;
    if (!at) continue;
    const [was, now] = [seg.at - port[axis], moved[axis] - port[axis]];
    if (Math.sign(now) !== Math.sign(was) || Math.abs(now) < MIN_RUN) return false;
    if (Math.abs(now) <= Math.abs(was)) continue;
    // Stretched: nothing else on its line within reach, unless that edge may use this port too.
    const other = axis === 'x' ? 'y' : 'x';
    const [lo, hi] = [Math.min(port[axis], moved[axis]) - NUDGE_CLEAR, Math.max(port[axis], moved[axis]) + NUDGE_CLEAR];
    const card = ends[seg.edge]![role === 'out' ? 'from' : 'to'];
    for (const [id, q] of Object.entries(routes)) {
      if (id === seg.edge || ends[id]![role === 'out' ? 'from' : 'to'] === card) continue;
      for (let k = 1; k < q.length; k++) {
        const [u, v] = [q[k - 1]!, q[k]!];
        if (Math.abs(u[other] - port[other]) < 0.5 && Math.abs(v[other] - port[other]) < 0.5 && Math.min(u[axis], v[axis]) < hi && lo < Math.max(u[axis], v[axis])) return false;
      }
    }
  }
  return true;
}
