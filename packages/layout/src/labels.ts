import { measureText, polylineMidpoint, round, type Point, type Rect } from '@stackmap/core';
import { crosses } from './route';

// Edge label placement shared by the lane and ELK layouts: the viewer's pill (11px Geist, 8px padding each side,
// 20px tall) on a run of the route, clear of cards, other labels and other edges' lines.

export const LABEL_H = 20;
export const labelWidth = (text: string) => Math.ceil(measureText(text, 'sans400', 11)) + 16;

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** Side of an index square: about a card, so a label's surroundings are a few of them. */
const SQUARE = 200;
/** Things by the squares of the plane they touch, so a spot is only checked against what is near it. */
class Nearby<T> {
  private squares = new Map<number, T[]>();
  add(item: T, { x, y, width, height }: Rect) {
    this.visit(x, y, x + width, y + height, (key) => {
      const square = this.squares.get(key);
      if (square) square.push(item);
      else this.squares.set(key, [item]);
      return false;
    });
  }
  /** Whether `test` holds for anything in the squares the rectangle touches; it may be asked twice about one thing. */
  some({ x, y, width, height }: Rect, test: (item: T) => boolean): boolean {
    return this.visit(x, y, x + width, y + height, (key) => this.squares.get(key)?.some(test) ?? false);
  }
  private visit(x0: number, y0: number, x1: number, y1: number, each: (key: number) => boolean): boolean {
    for (let i = Math.floor(x0 / SQUARE); i <= Math.floor(x1 / SQUARE); i++) for (let j = Math.floor(y0 / SQUARE); j <= Math.floor(y1 / SQUARE); j++) if (each(i * 1e6 + j)) return true;
    return false;
  }
}
/** One straight run of a route, or of a frame's border, which has no edge id. */
interface Run {
  id?: string;
  a: Point;
  b: Point;
}
const boxOf = (a: Point, b: Point): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) });
function indexRuns(lines: { id?: string; pts: Point[] }[]): Nearby<Run> {
  const near = new Nearby<Run>();
  for (const { id, pts } of lines) for (let i = 1; i < pts.length; i++) near.add({ id, a: pts[i - 1]!, b: pts[i]! }, boxOf(pts[i - 1]!, pts[i]!));
  return near;
}
function indexRects(rects: Rect[]): Nearby<Rect> {
  const near = new Nearby<Rect>();
  for (const r of rects) near.add(r, r);
  return near;
}
const NOTHING = new Nearby<never>();
const claim = (taken: Nearby<Rect>, pill: Rect) => taken.add(pill, pill);
const covers = (rects: Nearby<Rect>, pill: Rect) => rects.some(pill, (r) => overlaps(pill, r));
/** Whether any run (the edge's own aside) goes through the rectangle. */
const crossed = (r: Rect, runs: Nearby<Run>, own?: string) => runs.some(r, (l) => (own === undefined || l.id !== own) && crosses(l.a, l.b, r));
/** Whether a run of another edge comes within `d` of the point. */
const within = (p: Point, runs: Nearby<Run>, d: number, own?: string) => d > 0 && runs.some({ x: p.x - d, y: p.y - d, width: 2 * d, height: 2 * d }, (l) => l.id !== own && distance(p, [l.a, l.b]) < d);
/** Distance from a point to the nearest segment of a polyline. */
function distance(p: Point, pts: Point[]): number {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [a, b] = [pts[i - 1]!, pts[i]!];
    const x = Math.max(Math.min(a.x, b.x), Math.min(p.x, Math.max(a.x, b.x)));
    const y = Math.max(Math.min(a.y, b.y), Math.min(p.y, Math.max(a.y, b.y)));
    best = Math.min(best, Math.hypot(p.x - x, p.y - y));
  }
  return best;
}
const pillAt = (p: Point, w: number): Rect => ({ x: p.x - w / 2, y: p.y - LABEL_H / 2, width: w, height: LABEL_H });
/** Off the left or top edge there is no diagram to grow into. */
const offCanvas = (pill: Rect) => pill.x < 0 || pill.y < 0;
/** Room kept between a label or a route and the edge of the diagram. */
export const EDGE_ROOM = 16;

/**
 * The diagram's bounds, grown to hold any label that hangs past the right or bottom edge: a pill beside an outer
 * run can reach past what the cards and routes need. (Nothing is placed past the left or top edge.)
 */
export function boundsWithLabels<B extends { width: number; height: number }>(bounds: B, edges: { id: string; label?: string }[], labels: Record<string, Point>): B {
  let { width, height } = bounds;
  for (const e of edges) {
    const p = labels[e.id];
    if (!p || !e.label) continue;
    width = Math.max(width, round(p.x + labelWidth(e.label) / 2 + EDGE_ROOM));
    height = Math.max(height, round(p.y + LABEL_H / 2 + EDGE_ROOM));
  }
  return { ...bounds, width, height };
}

/** A group frame: labels keep off its border and its title. */
export interface LabelFrame {
  rect: Rect;
  /** height of the title band along the frame's top */
  band: number;
  /** the title's width from the frame's left edge, when it is longer than the usual strip */
  title?: number;
}
/** Where along its route a label should sit: by the target on a fan-out, by the source on a fan-in. */
type Bias = 'start' | 'mid' | 'end';
// The frame title's box: most titles are short, so a strip from the corner covers them; a longer one says so.
const TITLE = { width: 160, height: 28 };

/** Frame borders as closed polylines, and the strips their titles take. */
function frameObstacles(frames: LabelFrame[]): { lines: Point[][]; titles: Rect[] } {
  return {
    lines: frames.map(({ rect: r }) => [
      { x: r.x, y: r.y },
      { x: r.x + r.width, y: r.y },
      { x: r.x + r.width, y: r.y + r.height },
      { x: r.x, y: r.y + r.height },
      { x: r.x, y: r.y },
    ]),
    titles: frames.map(({ rect: r, band, title = 0 }) => ({ x: r.x, y: r.y, width: Math.min(r.width, Math.max(title, TITLE.width)), height: Math.max(band, TITLE.height) })),
  };
}

/** A card with three or more edges leaving (or entering) puts their labels by their other ends, where they differ. */
function biases(edges: { id: string; from?: string; to?: string }[]): Map<string, Bias> {
  const outs = new Map<string, number>();
  const ins = new Map<string, number>();
  for (const e of edges) {
    if (!e.from || !e.to || e.from === e.to) continue;
    outs.set(e.from, (outs.get(e.from) ?? 0) + 1);
    ins.set(e.to, (ins.get(e.to) ?? 0) + 1);
  }
  return new Map(
    edges.map((e) => {
      const fanOut = e.from ? (outs.get(e.from) ?? 0) : 0;
      const fanIn = e.to ? (ins.get(e.to) ?? 0) : 0;
      return [e.id, fanOut >= 3 && fanOut > fanIn ? 'end' : fanIn >= 3 && fanIn > fanOut ? 'start' : 'mid'];
    }),
  );
}

/**
 * Every label of a laid-out diagram, in draft order. A label goes on the longest run of its route that holds its
 * pill clear of cards, other labels and other edges' lines, nearer its own edge than any other: on a run of its own
 * if one has room, else beside a trunk it shares. Along a run it may slide off the midpoint to clear a neighbour.
 * Horizontal runs are preferred. Where no spot clears the lines, one that clears cards and labels does,
 * and failing that the middle of the longest run. With `keepMidpoints`, a label whose route midpoint is already
 * clear stays there (where the viewer drew it before full layouts placed labels), so only the crowded ones move.
 * Frames' borders count as lines; their titles and the `symbols` at the ends of lines as cards. On a fan-out or fan-in a label sits as near the far card
 * as it fits, so it reads with the card it names instead of joining a cluster at the shared one.
 * `misfit` is the widest label that found no fully clear spot, 0 when all did; `unseated` counts them, and
 * `forced` counts those that could only go over a card or another label.
 */
export function placeLabels(
  edges: { id: string; label?: string; from?: string; to?: string }[],
  routes: Record<string, Point[]>,
  cardRects: Rect[],
  keepMidpoints = false,
  frames: LabelFrame[] = [],
  symbols: Rect[] = [],
): { labels: Record<string, Point>; misfit: number; unseated: number; forced: number } {
  const labelled = edges.filter((e) => e.label && routes[e.id]);
  const { lines: borders, titles } = frameObstacles(frames);
  const cards = indexRects([...cardRects, ...titles, ...symbols]);
  const bias = biases(edges);
  const drawn = Object.entries(routes).map(([id, pts]) => ({ id, pts }));
  const rivals = indexRuns(drawn);
  const lines = indexRuns([...drawn, ...borders.map((pts) => ({ pts }))]);
  const taken = new Nearby<Rect>();
  const spots = new Map<string, Point>();
  if (keepMidpoints) {
    for (const e of labelled) {
      if (bias.get(e.id) !== 'mid') continue;
      const p = polylineMidpoint(routes[e.id]!);
      const pill = pillAt(p, labelWidth(e.label!));
      if (offCanvas(pill) || covers(cards, pill) || covers(taken, pill) || crossed(pill, lines, e.id)) continue;
      // Claimed now, so a later label whose midpoint lands here is the one that moves.
      claim(taken, pill);
      spots.set(e.id, { x: round(p.x), y: round(p.y) });
    }
  }
  // Runs an edge has to itself first, for every label, before any label settles beside a trunk it shares.
  for (const e of labelled) {
    if (spots.has(e.id)) continue;
    const spot = findLabelSpot(routes[e.id]!, e.label!, cards, taken, lines, bias.get(e.id), rivals, false, e.id);
    if (spot) spots.set(e.id, spot);
  }
  let misfit = 0;
  let unseated = 0;
  for (const e of labelled) {
    if (spots.has(e.id)) continue;
    const spot = findLabelSpot(routes[e.id]!, e.label!, cards, taken, lines, bias.get(e.id), rivals, true, e.id);
    if (spot) spots.set(e.id, spot);
    else {
      misfit = Math.max(misfit, labelWidth(e.label!));
      unseated++;
    }
  }
  let forced = 0;
  for (const e of labelled) {
    if (spots.has(e.id)) continue;
    const spot = findLabelSpot(routes[e.id]!, e.label!, cards, taken, NOTHING, bias.get(e.id));
    if (!spot) forced++;
    spots.set(e.id, spot ?? claimFallback(routes[e.id]!, e.label!, cards, taken));
  }
  return { labels: Object.fromEntries(spots), misfit, unseated, forced };
}

/** A spot that fits, claimed in `taken`; null when none does. */
function findLabelSpot(
  points: Point[],
  text: string,
  cards: Nearby<Rect>,
  taken: Nearby<Rect>,
  lines: Nearby<Run>,
  bias: Bias = 'mid',
  /** other edges' routes: a spot nearer one of them than its own would read as naming that edge */
  rivals: Nearby<Run> = NOTHING,
  /** whether the label may hang off a run a rival also takes: a trunk the edge shares */
  shared = false,
  /** the edge's id, whose own route in `lines` and `rivals` doesn't count */
  own?: string,
): Point | null {
  const w = labelWidth(text);
  let best: { p: Point; score: number } | null = null;
  const total = points.slice(1).reduce((s, b, i) => s + Math.abs(b.x - points[i]!.x) + Math.abs(b.y - points[i]!.y), 0);
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const horizontal = a.y === b.y;
    const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const from = walked;
    walked += len;
    const room = horizontal ? len >= w + 16 : len >= LABEL_H + 16;
    if (!room) continue;
    // On the line first; else just beside it: right then left of a vertical run, above then below a horizontal one
    // (a pause/resume pair on parallel runs gets one pill above and one below).
    const beside = horizontal ? LABEL_H / 2 + 3 : w / 2 + 4;
    const offsets: [number, number][] = horizontal ? [[0, 0], [0, -beside], [0, beside]] : [[0, 0], [beside, 0], [-beside, 0]];
    // The middle of the run first; a biased label, the end of the run nearer its far card.
    const stops = bias === 'end' ? [0.8, 0.65, 0.5, 0.35, 0.2] : bias === 'start' ? [0.2, 0.35, 0.5, 0.65, 0.8] : [0.5, 0.35, 0.65, 0.2, 0.8];
    search: for (const [dx, dy] of offsets) {
      for (const t of stops) {
        const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
        const p = { x: round(at.x + dx), y: round(at.y + dy) };
        const pill = pillAt(p, w);
        if (offCanvas(pill) || covers(cards, pill) || covers(taken, pill) || crossed(pill, lines, own)) continue;
        if (within(p, rivals, distance(p, points), own) || (!shared && within(at, rivals, 0.5, own))) continue;
        // Longer and horizontal runs first; off-centre and off-line spots lose a little. A biased label goes as near
        // its far end as it fits instead.
        const reach = bias === 'end' ? total - (from + t * len) : bias === 'start' ? from + t * len : null;
        const score = (reach === null ? (horizontal ? 2 : 1) * len - Math.abs(t - 0.5) * 40 : -reach + (horizontal ? 20 : 0)) - (dx || dy ? 30 : 0);
        if (!best || score > best.score) best = { p, score };
        break search;
      }
    }
  }
  if (!best) return null;
  claim(taken, pillAt(best.p, w));
  return best.p;
}

/**
 * No spot fits: the middle of the longest run, overlapping whatever is there. Where that is off the canvas, the
 * middle of the run where the label covers least once pushed back onto it.
 */
function claimFallback(points: Point[], text: string, cards: Nearby<Rect>, taken: Nearby<Rect>): Point {
  const w = labelWidth(text);
  const length = ([a, b]: readonly [Point, Point]) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  const runs = points.slice(1).map((b, i) => [points[i]!, b] as const);
  const middles = runs.sort((r, s) => length(s) - length(r)).map(([a, b]) => ({ x: round((a.x + b.x) / 2), y: round((a.y + b.y) / 2) }));
  let p = middles[0]!;
  if (offCanvas(pillAt(p, w))) {
    const covered = (q: Point) => {
      const [pill, under] = [pillAt(q, w), new Set<Rect>()];
      for (const rects of [cards, taken]) rects.some(pill, (r) => overlaps(pill, r) && !under.add(r));
      return under.size;
    };
    const inside = middles.map((q) => ({ x: Math.max(q.x, w / 2), y: Math.max(q.y, LABEL_H / 2) }));
    p = inside.reduce((best, q) => (covered(q) < covered(best) ? q : best));
  }
  claim(taken, pillAt(p, w));
  return p;
}
