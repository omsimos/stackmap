import type { Rect } from '@stackmap/core';

export interface Graph {
  /** edge ids by source node */
  out: Map<string, string[]>;
  /** edge ids by target node */
  in: Map<string, string[]>;
  ends: Map<string, { from: string; to: string }>;
  /** edge ids in authored order (a sequence's time order) */
  order: string[];
  /** replies and roll-backs (`kind: "return"`) */
  returns: Set<string>;
  /** a sequence: routes must follow time */
  timed: boolean;
}

export function buildGraph(nodeIds: string[], edges: { id: string; from: string; to: string; kind?: string }[], { timed = false } = {}): Graph {
  const out = new Map(nodeIds.map((id) => [id, [] as string[]]));
  const inn = new Map(nodeIds.map((id) => [id, [] as string[]]));
  const ends = new Map<string, { from: string; to: string }>();
  for (const e of edges) {
    if (!out.has(e.from) || !inn.has(e.to)) continue;
    out.get(e.from)!.push(e.id);
    inn.get(e.to)!.push(e.id);
    ends.set(e.id, { from: e.from, to: e.to });
  }
  const returns = new Set(edges.filter((e) => e.kind === 'return' && ends.has(e.id)).map((e) => e.id));
  return { out, in: inn, ends, order: [...ends.keys()], returns, timed };
}

/** The node plus everything upstream of it and everything downstream of it (not sideways). */
export function reachable(g: Graph, start: string): { nodes: Set<string>; edges: Set<string> } {
  const downstream = walk(g, start, 'out');
  const upstream = walk(g, start, 'in');
  const edges = new Set([...g.ends].filter(([, e]) => downstream.has(e.from) || upstream.has(e.to)).map(([id]) => id));
  return { nodes: new Set([...downstream.keys(), ...upstream.keys()]), edges };
}

interface Route {
  from: string;
  to: string;
  /** every node and edge on some directed path from `from` to `to` */
  nodes: Set<string>;
  edges: Set<string>;
  /** one shortest path, as the edges taken in order */
  steps: string[];
  /** no path ran from → to, so this is the one from `to` back to `from` */
  reversed: boolean;
}

/** Everything reached from `start`, each with the edge that first got there; `stop` is reached but never walked through. */
function walk(g: Graph, start: string, dir: 'out' | 'in', use: (e: string) => boolean = () => true, stop?: string): Map<string, string | null> {
  const via = new Map<string, string | null>([[start, null]]);
  const queue = [start];
  while (queue.length) {
    const id = queue.shift()!;
    if (id === stop) continue;
    for (const e of g[dir].get(id) ?? []) {
      if (!use(e)) continue;
      const next = dir === 'out' ? g.ends.get(e)!.to : g.ends.get(e)!.from;
      if (!via.has(next)) {
        via.set(next, e);
        queue.push(next);
      }
    }
  }
  return via;
}

type Found = Omit<Route, 'reversed'>;

/** On a directed path a → b over the edges `use` allows; edges into a or out of b never count. */
function directed(g: Graph, a: string, b: string, use: (e: string) => boolean): Found | null {
  // Neither walk passes through the other end: what only a loop back through a or b reaches isn't on the way.
  const ahead = walk(g, a, 'out', use, b);
  if (!ahead.has(b)) return null;
  const behind = walk(g, b, 'in', use, a);
  const nodes = new Set([...ahead.keys()].filter((n) => behind.has(n)));
  const edges = new Set(
    [...g.ends].filter(([id, e]) => use(id) && nodes.has(e.from) && nodes.has(e.to) && e.to !== a && e.from !== b).map(([id]) => id),
  );
  // Breadth first, so the way it first got to b is a shortest one.
  const via = walk(g, a, 'out', (e) => edges.has(e), b);
  const steps: string[] = [];
  for (let at = b; at !== a; at = g.ends.get(via.get(at)!)!.from) steps.unshift(via.get(at)!);
  return { from: a, to: b, nodes, edges, steps };
}

/**
 * A route in time (a sequence): every message on some chain a → … → b where each hop is a later message than
 * the one before. The steps are the chain that reaches b first.
 */
function timed(g: Graph, a: string, b: string): Found | null {
  // A chain starts at its only a and ends at its only b: what only a detour through them reaches isn't on the way.
  const messages = g.order.map((id, t) => ({ id, t, ...g.ends.get(id)! })).filter(({ from, to }) => from !== to && to !== a && from !== b);
  // Earliest time each participant hears from a (a itself: before the first message), and how.
  const reached = new Map([[a, -1]]);
  const how = new Map<string, string>();
  for (const { id, t, from, to } of messages) {
    if (!reached.has(from) || reached.has(to)) continue;
    reached.set(to, t);
    how.set(to, id);
  }
  if (!reached.has(b)) return null;
  // Latest time each participant can still get word to b (b itself: after the last message).
  const latest = new Map([[b, Infinity]]);
  for (const { t, from, to } of [...messages].reverse()) if (latest.has(to) && !latest.has(from)) latest.set(from, t);
  const onTheWay = messages.filter(({ t, from, to }) => reached.has(from) && reached.get(from)! < t && latest.has(to) && latest.get(to)! > t);
  const edges = new Set(onTheWay.map(({ id }) => id));
  const nodes = new Set(onTheWay.flatMap(({ from, to }) => [from, to]));
  const steps: string[] = [];
  for (let node = b; node !== a; node = g.ends.get(how.get(node)!)!.from) steps.unshift(how.get(node)!);
  return { from: a, to: b, nodes, edges, steps };
}

/**
 * The route between two nodes along authored edges only (never inferred from the drawing): everything on a
 * directed path from `a` to `b`, or from `b` to `a` when no path runs forward. Replies are left out unless nothing
 * connects without them (each would close a loop back to its caller and light the whole diagram); a sequence's
 * route follows time instead. Null when no route exists.
 */
export function routeBetween(g: Graph, a: string, b: string): Route | null {
  if (!g.out.has(a) || !g.out.has(b) || a === b) return null;
  const tries: ((x: string, y: string) => Found | null)[] = g.timed
    ? [(x, y) => timed(g, x, y)]
    : [(x, y) => directed(g, x, y, (e) => !g.returns.has(e)), (x, y) => directed(g, x, y, () => true)];
  for (const find of tries) {
    const forward = find(a, b);
    if (forward) return { ...forward, reversed: false };
    const back = find(b, a);
    if (back) return { ...back, reversed: true };
  }
  return null;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/** An offset on screen as the distance ahead in a direction, and to the right of someone facing that way. */
const FACING: Record<Direction, (x: number, y: number) => [ahead: number, aside: number]> = {
  right: (x, y) => [x, y],
  down: (x, y) => [y, -x],
  left: (x, y) => [-x, -y],
  up: (x, y) => [-y, x],
};

/** The lowest cost wins, then the lowest tie-break; null when the card doesn't lie that way. */
type Rank = (ahead: number, aside: number) => [cost: number, tieBreak: number] | null;

/** Off-axis distance counts double, so an aligned card beats a slightly closer diagonal one. */
const alignedFirst: Rank = (ahead, aside) => (ahead > 0 ? [ahead + 2 * Math.abs(aside), 0] : null);

/**
 * Every card lies ahead in exactly one direction, and the nearest that way is never further from it than here: going
 * towards a card always gets there.
 */
const quarterOnly: Rank = (ahead, aside) => (-ahead < aside && aside <= ahead ? [ahead + Math.abs(aside), ahead] : null);

function nearest(rects: Record<string, Rect>, from: string, dir: Direction, rank: Rank): string | undefined {
  const centre = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const o = centre(rects[from]!);
  let best: string | undefined;
  let lowest = [Infinity, Infinity];
  for (const [id, r] of Object.entries(rects)) {
    const p = centre(r);
    const ranked = rank(...FACING[dir](p.x - o.x, p.y - o.y));
    if (ranked && (ranked[0] < lowest[0]! || (ranked[0] === lowest[0] && ranked[1] < lowest[1]!))) [best, lowest] = [id, ranked];
  }
  return best;
}

function reachesEveryCard(rects: Record<string, Rect>, rank: Rank): boolean {
  const ids = Object.keys(rects);
  const moves = new Map(ids.map((id) => [id, (Object.keys(FACING) as Direction[]).map((d) => nearest(rects, id, d, rank) ?? id)]));
  return ids.every((start) => {
    const reached = new Set([start]);
    for (const at of reached) for (const to of moves.get(at)!) reached.add(to);
    return reached.size === ids.length;
  });
}

// Kept per layout: a held arrow asks many times a second.
const ranks = new WeakMap<Record<string, Rect>, Rank>();

/** The card an arrow key moves to: the nearest in that direction, chosen so that arrows lead from any card to every other. */
export function neighbourInDirection(rects: Record<string, Rect>, from: string, dir: Direction): string | undefined {
  const rank = ranks.get(rects) ?? (reachesEveryCard(rects, alignedFirst) ? alignedFirst : quarterOnly);
  ranks.set(rects, rank);
  return nearest(rects, from, dir, rank) ?? nearest(rects, from, dir, alignedFirst);
}
