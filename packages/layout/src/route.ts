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

/** A least-cost-first queue of search states, reused across searches. A cost and its state lie side by side in memory. */
class Heap {
  private items = new Float64Array(4096);
  /** twice the number of states */
  private end = 0;
  clear() {
    this.end = 0;
  }
  /** The lowest cost, or Infinity when empty. */
  get least(): number {
    return this.end ? this.items[0]! : Infinity;
  }
  push(cost: number, state: number) {
    if (this.end === this.items.length) {
      const grown = new Float64Array(this.end * 2);
      grown.set(this.items);
      this.items = grown;
    }
    const items = this.items;
    let i = this.end;
    this.end += 2;
    while (i > 0) {
      const parent = ((i - 2) >> 2) * 2;
      const above = items[parent]!;
      if (above <= cost) break;
      items[i] = above;
      items[i + 1] = items[parent + 1]!;
      i = parent;
    }
    items[i] = cost;
    items[i + 1] = state;
  }
  /** Removes the state at `least`. */
  pop(): number {
    const items = this.items;
    const top = items[1]!;
    const end = (this.end -= 2);
    const cost = items[end]!;
    const state = items[end + 1]!;
    let i = 0;
    for (let child = 2; child < end; child = i * 2 + 2) {
      let least = items[child]!;
      if (child + 2 < end && items[child + 2]! < least) {
        child += 2;
        least = items[child]!;
      }
      if (least >= cost) break;
      items[i] = least;
      items[i + 1] = items[child + 1]!;
      i = child;
    }
    items[i] = cost;
    items[i + 1] = state;
    return top;
  }
}

/** Per cell: a bit for each direction (`1 << Dir`) whose step is open, then these. */
const TAKEN = 16;
const RULED = 32;
const GOAL = 64;

/**
 * Every crossing of a channel column and a channel row, as cell `row * width + column`. What a route passes is counted
 * per cell, or per step: `2 * cell` for the step to the right of a cell, `2 * cell + 1` for the one below it.
 */
interface Grid {
  xs: number[];
  ys: number[];
  width: number;
  columnOf: Map<number, number>;
  rowOf: Map<number, number>;
  x: Float64Array;
  y: Float64Array;
  flags: Uint8Array;
  /** routes through each cell, routes along each step, and port runs kept clear along each step */
  through: Int32Array;
  along: Int32Array;
  kept: Int32Array;
  /** search scratch: a cell's `away` and its four states' `dist` are valid when its `stamp` is the current search's */
  stamp: Int32Array;
  away: Float64Array;
  dist: Float64Array;
  prev: Int32Array;
  generation: number;
  heap: Heap;
}

/** The first index whose value is past `v` (or at it, with `orAt`), in ascending `list`. */
function firstPast(list: number[], v: number, orAt = false): number {
  let [lo, hi] = [0, list.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (orAt ? list[mid]! >= v : list[mid]! > v) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

function buildGrid(channelXs: number[], channelYs: number[], blocked: Rect[], ruled: number[]): Grid {
  const lines = (vs: number[]) => [...new Set(vs.map(round))].sort((a, b) => a - b);
  const [xs, ys] = [lines(channelXs), lines(channelYs)];
  const width = xs.length;
  const cells = width * ys.length;
  const flags = new Uint8Array(cells);
  const x = new Float64Array(cells);
  const y = new Float64Array(cells);
  const onRule = new Set(ruled.map(round));
  for (let row = 0, cell = 0; row < ys.length; row++) {
    const rule = onRule.has(ys[row]!) ? RULED : 0;
    for (let column = 0; column < width; column++, cell++) {
      x[cell] = xs[column]!;
      y[cell] = ys[row]!;
      flags[cell] = rule | (column + 1 < width ? 1 : 0) | (row + 1 < ys.length ? 2 : 0) | (column ? 4 : 0) | (row ? 8 : 0);
    }
  }
  const close = (cell: number, dir: Dir) => {
    flags[cell]! &= ~(1 << dir);
    flags[cell + (dir ? width : 1)]! &= ~(4 << dir);
  };
  for (const r of blocked) {
    const [left, right] = [firstPast(xs, r.x), firstPast(xs, r.x + r.width, true)];
    const [top, bottom] = [firstPast(ys, r.y), firstPast(ys, r.y + r.height, true)];
    // A step over the rectangle can start before it and end past it, with no cell inside.
    for (let row = top; row < bottom; row++) for (let c = Math.max(0, left - 1); c < right && c + 1 < width; c++) close(row * width + c, 0);
    for (let row = Math.max(0, top - 1); row < bottom && row + 1 < ys.length; row++) for (let c = left; c < right; c++) close(row * width + c, 1);
    for (let row = top; row < bottom; row++) for (let c = left; c < right; c++) flags[row * width + c]! |= TAKEN;
  }
  return {
    xs,
    ys,
    width,
    columnOf: new Map(xs.map((v, i) => [v, i])),
    rowOf: new Map(ys.map((v, i) => [v, i])),
    x,
    y,
    flags,
    through: new Int32Array(cells),
    along: new Int32Array(cells * 2),
    kept: new Int32Array(cells * 2),
    stamp: new Int32Array(cells),
    away: new Float64Array(cells),
    dist: new Float64Array(cells * 4),
    prev: new Int32Array(cells * 4),
    generation: 0,
    heap: new Heap(),
  };
}

/** The free cell at a point, if there is one. */
function cellAt(grid: Grid, p: Point): number | undefined {
  const [column, row] = [grid.columnOf.get(round(p.x)), grid.rowOf.get(round(p.y))];
  if (column === undefined || row === undefined) return undefined;
  const cell = row * grid.width + column;
  return grid.flags[cell]! & TAKEN ? undefined : cell;
}
/** The step between two neighbouring cells. */
const stepOf = (grid: Grid, a: number, b: number) => 2 * Math.min(a, b) + (Math.abs(a - b) === 1 && grid.width > 1 ? 0 : 1);

/** A stretch of an axis-aligned line. */
interface Span {
  vertical: boolean;
  /** the line's fixed coordinate */
  at: number;
  lo: number;
  hi: number;
}
function spanOf(p: Point, q: Point): Span {
  const vertical = p.x === q.x;
  const [a, b] = vertical ? [p.y, q.y] : [p.x, q.x];
  return { vertical, at: round(vertical ? p.x : p.y), lo: Math.min(a, b), hi: Math.max(a, b) };
}
/** Every grid step a stretch overlaps. */
function stepsOver(grid: Grid, { vertical, at, lo, hi }: Span): number[] {
  const line = (vertical ? grid.columnOf : grid.rowOf).get(at);
  if (line === undefined) return [];
  const stops = vertical ? grid.ys : grid.xs;
  const steps: number[] = [];
  for (let i = Math.max(0, firstPast(stops, lo) - 1); i + 1 < stops.length && stops[i]! < hi; i++) steps.push(vertical ? 2 * (i * grid.width + line) + 1 : 2 * (line * grid.width + i));
  return steps;
}

/** Cost of touching a point another, unrelated edge already runs through (a crossing or a merge). */
const CROSS = 40;
/** How far past its two cards a route's first search looks. */
const REGION = 360;

type Role = 'in' | 'out';
/** One slot on one side of a card, with the edges that attach there: they share it only in one direction and tone. */
interface Port {
  side: Side;
  slot: Slot;
  /** the grid cell its stub ends at, if that is free */
  cell: number | undefined;
  /** its run, and PORT_CLEAR past its stub */
  reach: Span;
  role?: Role;
  tones: Set<string>;
  pairs: Set<string>;
}
/** A port an edge may take, at a cost. */
interface Stub {
  port: Port;
  cell: number;
  cost: number;
}
interface Path {
  cells: number[];
  src: Port;
  dst: Port;
  cost: number;
}
/** An edge already routed: its cells, and the steps between them. */
interface Trail {
  from: string;
  to: string;
  cells: number[];
  steps: number[];
}

const listIn = <K, V>(map: Map<K, V[]>, key: K): V[] => {
  let list = map.get(key);
  if (!list) map.set(key, (list = []));
  return list;
};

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
      xs.push(stubPoint(r, 'top', slot).x);
      ys.push(stubPoint(r, 'left', slot).y);
    }
    xs.push(r.x - STUB, r.x + r.width + STUB);
    ys.push(r.y - STUB, r.y + r.height + STUB);
  }
  const blocked = [...Object.values(nodes).map((r) => inflate(r, MARGIN)), ...obstacles];
  const grid = buildGrid(xs, ys, blocked, channels.ruled ?? []);
  const out: Record<string, Point[]> = {};

  const portsOf = new Map<string, Port[]>();
  const portsAt = (node: string): Port[] => {
    let ports = portsOf.get(node);
    if (!ports) {
      const r = nodes[node]!;
      ports = SIDES.flatMap((side) =>
        SLOTS.map((slot) => {
          const [p, q] = [portPoint(r, side, slot), stubPoint(r, side, slot)];
          const d = SIDE_DIR[side];
          const reach = spanOf(p, { x: q.x + DX[d]! * PORT_CLEAR, y: q.y + DY[d]! * PORT_CLEAR });
          return { side, slot, cell: cellAt(grid, q), reach, tones: new Set<string>(), pairs: new Set<string>() };
        }),
      );
      portsOf.set(node, ports);
    }
    return ports;
  };

  // The runs of the routes so far, by line: vertical ones by their x, horizontal ones by their y.
  const runsAt = { vertical: new Map<number, (Span & { from: string; to: string })[]>(), horizontal: new Map<number, (Span & { from: string; to: string })[]>() };
  const stubs = (choices: PortChoice[], node: string, role: Role, tone: string, pair: string): Stub[] => {
    const listed = new Map(choices.map((c) => [c.side, c.cost]));
    return portsAt(node).flatMap((port): Stub[] => {
      const { side, slot, cell, reach } = port;
      if (cell === undefined) return [];
      // Two edges between the same two cards never share a port: they would draw as one line with two labels.
      const clash = !port.role ? 0 : port.role !== role ? MISLEADING : port.pairs.has(pair) || !port.tones.has(tone) ? BARRED : 0;
      // End to end on one line, two edges would draw as one between cards that share no edge.
      const met = (reach.vertical ? runsAt.vertical : runsAt.horizontal).get(reach.at)?.some((u) => (role === 'out' ? u.from : u.to) !== node && reach.lo < u.hi && u.lo < reach.hi);
      return [{ port, cell, cost: (listed.get(side) ?? ANY_SIDE) + Math.abs(slot) * SLOT_COST + clash + (met ? MISLEADING : 0) }];
    });
  };

  const leaving = new Map<string, Trail[]>();
  const entering = new Map<string, Trail[]>();
  /** Per role and card, the steps its port runs keep clear: `<role>:<node>`. */
  const keptBy = new Map<string, number[][]>();
  const keepClear = (span: Span, node: string, role: Role) => {
    const steps = stepsOver(grid, span);
    for (const s of steps) grid.kept[s]!++;
    listIn(keptBy, `${role}:${node}`).push(steps);
  };
  const claim = (node: string, port: Port, role: Role, tone: string, pair: string) => {
    port.role ??= role;
    port.tones.add(tone);
    port.pairs.add(pair);
    keepClear(port.reach, node, role);
  };
  // Fan-out from one card and fan-in to one card share a trunk on purpose, and edges that may use a port themselves
  // run along its line freely: while an edge is routed, what it may share isn't counted.
  const count = (from: string, to: string, by: 1 | -1) => {
    for (const trail of [...(leaving.get(from) ?? []), ...(entering.get(to) ?? []).filter((t) => t.from !== from)]) {
      for (const c of trail.cells) grid.through[c]! += by;
      for (const s of trail.steps) grid.along[s]! += by;
    }
    for (const steps of [...(keptBy.get(`out:${from}`) ?? []), ...(keptBy.get(`in:${to}`) ?? [])]) for (const s of steps) grid.kept[s]! += by;
  };

  for (const req of requests) {
    const src = nodes[req.from]!;
    const dst = nodes[req.to]!;
    const tone = req.tone ?? '';
    const pair = `${req.from}>${req.to}`;
    const starts = stubs(req.sources, req.from, 'out', tone, pair);
    const goals = stubs(req.targets, req.to, 'in', tone, pair);
    // Search near the two cards first (most routes stay local); only a route that needs more room gets the grid.
    const box = { x0: Math.min(src.x, dst.x) - REGION, y0: Math.min(src.y, dst.y) - REGION, x1: Math.max(src.x + src.width, dst.x + dst.width) + REGION, y1: Math.max(src.y + src.height, dst.y + dst.height) + REGION };
    const route = req.from === req.to ? roundACorner : search;
    count(req.from, req.to, -1);
    const path = route(grid, starts, goals, box) ?? route(grid, starts, goals);
    count(req.from, req.to, 1);
    if (!path) {
      // Boxed in (every stub blocked): out of the right side, into the left, square at both ends. It may cross a
      // card, but it is never diagonal and never meets a card along its side.
      const a = portPoint(src, 'right');
      const b = portPoint(dst, 'left');
      out[req.id] = [a, { x: a.x + STUB, y: a.y }, { x: a.x + STUB, y: b.y }, { x: b.x - STUB, y: b.y }, b];
      continue;
    }
    const { cells, src: from, dst: to } = path;
    claim(req.from, from, 'out', tone, pair);
    claim(req.to, to, 'in', tone, pair);
    const trail: Trail = { from: req.from, to: req.to, cells, steps: cells.slice(1).map((c, i) => stepOf(grid, cells[i]!, c)) };
    for (const c of trail.cells) grid.through[c]!++;
    for (const s of trail.steps) grid.along[s]!++;
    listIn(leaving, req.from).push(trail);
    listIn(entering, req.to).push(trail);
    const inner = cells.map((c) => ({ x: grid.x[c]!, y: grid.y[c]! }));
    const corners = simplify(inner);
    corners.slice(1).forEach((q, i) => {
      const run = spanOf(corners[i]!, q);
      listIn(run.vertical ? runsAt.vertical : runsAt.horizontal, run.at).push({ ...run, from: req.from, to: req.to });
    });
    const pts = [portPoint(src, from.side, from.slot), ...inner, portPoint(dst, to.side, to.slot)];
    out[req.id] = pts;
    // The whole straight run at each end stays on its port (a nudge never moves it), so it keeps its line as the
    // port itself does.
    for (const [node, role, ordered] of [
      [req.from, 'out', pts],
      [req.to, 'in', [...pts].reverse()],
    ] as const) {
      const vertical = ordered[0]!.x === ordered[1]!.x;
      let end = 1;
      while (end + 1 < ordered.length && (vertical ? ordered[end + 1]!.x === ordered[0]!.x : ordered[end + 1]!.y === ordered[0]!.y)) end++;
      keepClear(spanOf(ordered[0]!, ordered[end]!), node, role);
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
const roundACorner = (grid: Grid, starts: Stub[], goals: Stub[], box?: Box) =>
  SIDES.reduce<Path | null>((best, side) => search(grid, starts.filter((s) => s.port.side === side), goals.filter((s) => s.port.side !== side), box, best?.cost) ?? best, null);

const EVERYWHERE: Box = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };

/**
 * The cheapest route from a start to a goal, inside the box if one is given; none if it would cost `limit` or more.
 * It takes a few million steps in a large diagram, so it works on the grid's flat arrays and allocates nothing in its loop.
 */
function search(grid: Grid, starts: Stub[], goals: Stub[], { x0, y0, x1, y1 }: Box = EVERYWHERE, limit = Infinity): Path | null {
  if (!starts.length || !goals.length) return null;
  const { x, y, width, flags, through, along, kept, stamp, away, dist, prev, heap } = grid;
  const generation = ++grid.generation;
  const goalCells = [...new Set(goals.map((s) => s.cell))];
  const goalXs = Float64Array.from(goalCells, (c) => x[c]!);
  const goalYs = Float64Array.from(goalCells, (c) => y[c]!);
  for (const c of goalCells) flags[c]! |= GOAL;
  const meet = (cell: number) => {
    stamp[cell] = generation;
    const cx = x[cell]!;
    const cy = y[cell]!;
    let least = Infinity;
    for (let i = 0; i < goalXs.length; i++) {
      const d = Math.abs(goalXs[i]! - cx) + Math.abs(goalYs[i]! - cy);
      if (d < least) least = d;
    }
    away[cell] = least;
    const s = cell * 4;
    dist[s] = dist[s + 1] = dist[s + 2] = dist[s + 3] = Infinity;
  };
  const portOf = new Map<number, Port>();
  heap.clear();
  for (const s of starts) {
    const state = s.cell * 4 + SIDE_DIR[s.port.side];
    if (stamp[s.cell] !== generation) meet(s.cell);
    if (s.cost < dist[state]!) {
      dist[state] = s.cost;
      prev[state] = -1;
      portOf.set(state, s.port);
      heap.push(s.cost + away[s.cell]!, state);
    }
  }
  let bound = limit;
  let last = -1;
  let dst: Port | undefined;
  for (let f = heap.least; f < bound; f = heap.least) {
    const state = heap.pop();
    const cell = state >> 2;
    const dir = state & 3;
    const g = dist[state]!;
    if (f - away[cell]! > g + 1e-6) continue;
    const at = flags[cell]!;
    if (at & GOAL) {
      for (const s of goals) {
        if (s.cell !== cell) continue;
        // Arriving heading into the card costs nothing; any other heading needs one more bend.
        const total = g + s.cost + (dir === (SIDE_DIR[s.port.side] + 2) % 4 ? 0 : BEND);
        if (total < bound) [bound, last, dst] = [total, state, s.port];
      }
    }
    const cx = x[cell]!;
    const cy = y[cell]!;
    const back = (dir + 2) & 3;
    for (let d = 0; d < 4; d++) {
      if (d === back || !(at & (1 << d))) continue;
      let to: number;
      let len: number;
      let toll = 0;
      let step: number;
      if (d & 1) {
        to = d === 1 ? cell + width : cell - width;
        const ty = y[to]!;
        if (ty < y0 || ty > y1) continue;
        len = Math.abs(cy - ty);
        step = 2 * (d === 1 ? cell : to) + 1;
      } else {
        to = d === 0 ? cell + 1 : cell - 1;
        const tx = x[to]!;
        if (tx < x0 || tx > x1) continue;
        len = Math.abs(cx - tx);
        step = 2 * (d === 0 ? cell : to);
      }
      if (along[step]! > 0) toll = SHARED * len;
      if (through[to]! > 0) toll += CROSS;
      if (kept[step]! > 0) toll += MISLEADING;
      // Along a line the diagram rules itself (a lane's edge) the edge would read as part of it.
      if (!(d & 1) && at & RULED) toll += BARRED;
      const cost = g + len + toll + (d === dir ? 0 : BEND);
      const next = to * 4 + d;
      if (stamp[to] !== generation) meet(to);
      if (cost < dist[next]! - 1e-9) {
        dist[next] = cost;
        prev[next] = state;
        heap.push(cost + away[to]!, next);
      }
    }
  }
  for (const c of goalCells) flags[c]! &= ~GOAL;
  if (!dst) return null;
  const cells: number[] = [];
  let first = last;
  for (let s = last; s >= 0; s = prev[s]!) {
    cells.push(s >> 2);
    first = s;
  }
  return { cells: cells.reverse(), src: portOf.get(first)!, dst, cost: bound };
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
  const clear = [...cards.map((r) => inflate(r, NUDGE_CLEAR)), ...obstacles];
  const solid = [...cards, ...obstacles];
  // A move stretches the runs either side of it, which can put one of those on another edge's line.
  for (let sweep = 0, moved = true; moved && sweep < SWEEPS; sweep++) {
    moved = false;
    for (const axis of ['x', 'y'] as const) {
      const runs = Object.entries(out).flatMap(([edge, pts]) => runsAcross(edge, pts, axis));
      const inner = runs.filter((r) => r.i > 0 && r.i + 1 < out[r.edge]!.length - 1);
      const near = new Map<number, Seg[]>();
      for (const r of runs) listIn(near, Math.floor(r.at)).push(r);
      // The first run on a line keeps it: the first time round, those still to come don't count.
      const waiting = new Set(sweep ? [] : inner);
      for (const seg of inner) {
        waiting.delete(seg);
        const inWay = (o: Seg) =>
          o.edge !== seg.edge && Math.min(o.hi, seg.hi) - Math.max(o.lo, seg.lo) > 0.5 && (o.at !== seg.at || !waiting.has(o)) && !mayShare(ends[o.edge]!, ends[seg.edge]!);
        const isFree = (at: number) => {
          for (let line = Math.floor(at) - 1; line <= Math.floor(at) + 1; line++) if (near.get(line)?.some((o) => Math.abs(o.at - at) < 0.5 && inWay(o))) return false;
          return true;
        };
        if (isFree(seg.at)) continue;
        const track = tracks(runs.filter(inWay).length).find((off) => isFree(seg.at + off) && !(axis === 'y' && ruled.some((y) => Math.abs(seg.at + off - y) < 0.5)) && fits(out, ends, clear, solid, seg, axis, off));
        if (track === undefined) continue;
        const pts = out[seg.edge]!;
        const line = near.get(Math.floor(seg.at))!;
        line.splice(line.indexOf(seg), 1);
        seg.at = round(seg.at + track);
        listIn(near, Math.floor(seg.at)).push(seg);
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
 * Whether a segment can move `off` along `axis`: the moved run stays on the canvas and out of the `clear` rectangles, the
 * runs either side of it (which stretch or shrink with it) stay out of the `solid` ones, and a port run
 * keeps MIN_RUN on its own side of its card and never stretches onto a line some other card's edge runs along.
 */
function fits(routes: Record<string, Point[]>, ends: Ends, clear: Rect[], solid: Rect[], seg: Seg, axis: Axis, off: number): boolean {
  const pts = routes[seg.edge]!;
  const [i, j] = [seg.i, seg.i + 1];
  const [a, b] = [i, j].map((k) => ({ ...pts[k]!, [axis]: round(seg.at + off) })) as [Point, Point];
  if (a[axis] < 0) return false;
  if (clear.some((r) => crosses(a, b, r))) return false;
  for (const [port, moved, at, role] of [
    [pts[i - 1]!, a, i === 1, 'out'],
    [pts[j + 1]!, b, j === pts.length - 2, 'in'],
  ] as const) {
    if (solid.some((r) => crosses(port, moved, r))) return false;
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
