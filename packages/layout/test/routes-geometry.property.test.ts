import { cardSize, type Point, type Rect } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { squared } from '../src/index';
import { nudge, portPoint, routeEdges, simplify, STUB, type RouteRequest, type Side } from '../src/route';
import { crosses, flaws, inflated, overlaps, portRuns, runLength, runsOf, sharedLength } from './routes-geometry';

const SIDES: Side[] = ['left', 'right', 'top', 'bottom'];
const SLOTS = [0, -1, 1, -2, 2] as const;
const PORTS_PER_SIDE = SLOTS.length;
const transposed = (p: Point): Point => ({ x: p.y, y: p.x });
const corners = (route: Point[]) => route.length - 2;

/** A route that turns at every corner, some of its points given twice. */
const turningRoute = (shortest: number) =>
  fc
    .record({ sideways: fc.boolean(), runs: fc.array(fc.record({ length: fc.integer({ min: shortest, max: 90 }), back: fc.boolean(), twice: fc.boolean() }), { minLength: 1, maxLength: 7 }) })
    .map(({ sideways, runs }) => {
      const clean: Point[] = [{ x: 500, y: 500 }];
      const given: Point[] = [{ x: 500, y: 500 }];
      runs.forEach((run, i) => {
        const from = clean.at(-1)!;
        const step = run.back ? -run.length : run.length;
        const to = sideways === (i % 2 === 0) ? { x: from.x + step, y: from.y } : { x: from.x, y: from.y + step };
        clean.push(to);
        given.push({ ...to }, ...(run.twice ? [{ ...to }] : []));
      });
      return { clean, given };
    });

/** How far each point of a route is off, in hundredths of a pixel. */
const drift = fc.array(fc.integer({ min: 0, max: 49 }), { minLength: 16, maxLength: 16 });
const drifting = (given: Point[], clean: Point[], off: number[]) =>
  given.map((p) => {
    const i = clean.findIndex((c) => c.x === p.x && c.y === p.y);
    return { x: p.x + off[2 * i]! / 100, y: p.y + off[2 * i + 1]! / 100 };
  });

describe('a route is drawn with only the points it needs', () => {
  it('keeps every corner, those given twice included', () =>
    fc.assert(
      fc.property(turningRoute(1), ({ clean, given }) => {
        expect(simplify(given)).toEqual(clean);
        expect(squared({ e: given })).toEqual({ e: clean });
      }),
      { numRuns: 1000 },
    ));

  it('drops a point on the way along a run', () =>
    fc.assert(
      fc.property(turningRoute(2), fc.nat(), ({ clean }, pick) => {
        const i = 1 + (pick % (clean.length - 1));
        const [a, b] = [clean[i - 1]!, clean[i]!];
        const between = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        expect(simplify([...clean.slice(0, i), between, ...clean.slice(i)])).toEqual(clean);
      }),
      { numRuns: 1000 },
    ));

  it('squares runs that are off by under half a pixel, keeps the corners and moves no end by a pixel', () =>
    fc.assert(
      fc.property(turningRoute(3), drift, ({ clean, given }, off) => {
        const drifted = drifting(given, clean, off);
        const route = squared({ e: drifted }).e!;
        expect(flaws(route)).toEqual([]);
        expect(corners(route)).toBe(corners(clean));
        for (const [end, was] of [[route[0]!, drifted[0]!], [route.at(-1)!, drifted.at(-1)!]] as const) expect(Math.hypot(end.x - was.x, end.y - was.y)).toBeLessThan(1);
      }),
      { numRuns: 1000 },
    ));

  it('squares edges that leave a card at one point alike, so they still do', () =>
    fc.assert(
      fc.property(fc.array(fc.tuple(turningRoute(3), drift), { minLength: 2, maxLength: 4 }), (trunk) => {
        const shared = trunk[0]![1];
        const routes = Object.fromEntries(trunk.map(([{ clean, given }, off], i) => [`e${i}`, drifting(given, clean, [...shared.slice(0, 2), ...off.slice(2)])]));
        const out = Object.values(squared(routes));
        for (const route of out) {
          expect(flaws(route)).toEqual([]);
          expect(route[0]).toEqual(out[0]![0]);
        }
      }),
      { numRuns: 1000 },
    ));
});

it('every port of a card lies on its side, clear of the corners', () => {
  const card = fc.record({ title: fc.string({ maxLength: 60 }), tag: fc.option(fc.string({ minLength: 1, maxLength: 20 }), { nil: undefined }), subtitle: fc.option(fc.string({ minLength: 1, maxLength: 60 }), { nil: undefined }) });
  return fc.assert(
    fc.property(card, fc.constantFrom(...SIDES), (content, side) => {
      const { width, height } = cardSize(content, 'compact');
      for (const slot of SLOTS) {
        const p = portPoint({ x: 0, y: 0, width, height }, side, slot);
        const along = side === 'top' || side === 'bottom' ? { at: p.x, of: width, across: p.y } : { at: p.y, of: height, across: p.x };
        expect(along.at).toBeGreaterThanOrEqual(6);
        expect(along.at).toBeLessThanOrEqual(along.of - 6);
        expect([0, side === 'left' || side === 'right' ? width : height]).toContain(along.across);
      }
    }),
    { numRuns: 300 },
  );
});

const CHANNEL = 400;
interface Corridor {
  routes: Record<string, Point[]>;
  ends: Record<string, { from: string; to: string }>;
  upright: boolean;
}
interface Turns {
  upright: boolean;
  left: number;
  right: number;
  starts: number[];
  stops: number[];
  from: number[];
  to: number[];
  /** how far beside the channel each turns */
  beside?: number[];
}
const turning = ({ upright, left, right, starts, stops, from, to, beside = [] }: Turns): Corridor => {
  const routes: Corridor['routes'] = {};
  const ends: Corridor['ends'] = {};
  starts.forEach((start, i) => {
    const stop = stops[i]!;
    if (start === stop) return;
    const x = CHANNEL + (beside[i] ?? 0);
    const route = [
      { x: CHANNEL - left, y: start },
      { x, y: start },
      { x, y: stop },
      { x: CHANNEL + right, y: stop },
    ];
    routes[`e${i}`] = upright ? route : route.map(transposed);
    ends[`e${i}`] = { from: `a${from[i]}`, to: `b${to[i]}` };
  });
  return { routes, ends, upright };
};
/**
 * Edges from ports on the left to ports on the right that all turn on one line, and the same scene on its side. Ports
 * that `face` share their lines with those across, so two edges can block each other's way to a track.
 */
const corridor = (gap: { min: number; max: number }, { face = false, beside = [0] } = {}): fc.Arbitrary<Corridor> =>
  fc
    .record({
      upright: fc.boolean(),
      left: fc.integer(gap),
      right: fc.integer(gap),
      starts: fc.shuffledSubarray([...Array(9).keys()], { minLength: 2, maxLength: 8 }),
      stops: fc.shuffledSubarray([...Array(9).keys()], { minLength: 9, maxLength: 9 }),
      from: fc.array(fc.nat(3), { minLength: 8, maxLength: 8 }),
      to: fc.array(fc.nat(3), { minLength: 8, maxLength: 8 }),
      beside: fc.array(fc.constantFrom(...beside), { minLength: 8, maxLength: 8 }),
    })
    .map((r) => turning({ ...r, starts: r.starts.map((s) => s * 40), stops: r.stops.map((s) => s * 40 + (face ? 0 : 20)) }));
/** Edges between cards of their own that all overlap on the line, so the last of them have to go past their ports. */
const crowdedCorridor = fc.record({ upright: fc.boolean(), left: fc.integer({ min: 12, max: 30 }), right: fc.integer({ min: 12, max: 30 }), count: fc.integer({ min: 6, max: 10 }) }).map(({ count, ...r }) => {
  const each = [...Array(count).keys()];
  return turning({ ...r, starts: each.map((i) => i * 40), stops: each.map((i) => 1000 + i * 40), from: each, to: each });
});
/** Two edges may lie over each other as a trunk: out of one card to two others, or into one card from two others. */
const isTrunk = (a: { from: string; to: string }, b: { from: string; to: string }) => (a.from === b.from) !== (a.to === b.to);
const pairs = <T>(list: T[]) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b] as const));
const middle = (route: Point[]) => [route[1]!, route[2]!] as const;

describe('edges that turn on one line, or beside it', () => {
  it('each get a line of their own where there is room, unless they are one trunk', () =>
    fc.assert(
      fc.property(corridor({ min: 100, max: 200 }, { beside: [0, 0, 8, -8, 16] }), ({ routes, ends }) => {
        const out = nudge(routes, ends);
        for (const [a, b] of pairs(Object.keys(routes))) if (!isTrunk(ends[a]!, ends[b]!)) expect(sharedLength(middle(out[a]!), middle(out[b]!)), `${a} on ${b}`).toBeLessThanOrEqual(0.5);
      }),
      { numRuns: 1000 },
    ));

  it('keep their ports, and an arrowhead of straight run that leaves the card the way it did', () =>
    fc.assert(
      fc.property(fc.oneof(corridor({ min: 12, max: 60 }, { face: true }), crowdedCorridor), ({ routes, ends }) => {
        const out = nudge(routes, ends);
        for (const [id, route] of Object.entries(routes)) {
          expect([out[id]![0], out[id]!.at(-1)]).toEqual([route[0], route.at(-1)]);
          portRuns(out[id]!).forEach((run, end) => {
            const was = portRuns(route)[end]!;
            expect(runLength(run)).toBeGreaterThanOrEqual(12);
            expect([Math.sign(run[1].x - run[0].x), Math.sign(run[1].y - run[0].y)]).toEqual([Math.sign(was[1].x - was[0].x), Math.sign(was[1].y - was[0].y)]);
          });
        }
      }),
      { numRuns: 1000 },
    ));

  it('never move onto a card, nor onto a title or a mark', () =>
    fc.assert(
      fc.property(fc.boolean(), corridor({ min: 100, max: 200 }), fc.array(fc.record({ x: fc.integer({ min: 300, max: 480 }), y: fc.integer({ min: -20, max: 340 }), width: fc.integer({ min: 4, max: 60 }), height: fc.integer({ min: 4, max: 60 }) }), { minLength: 1, maxLength: 6 }), (marks, { routes, ends, upright }, blocks) => {
        const taken = blocks.map((r) => (upright ? r : { x: r.y, y: r.x, width: r.height, height: r.width })).filter((r) => !Object.values(routes).some((route) => runsOf(route).some((run) => crosses(run, r))));
        const out = marks ? nudge(routes, ends, [], [], taken) : nudge(routes, ends, taken);
        for (const [id, route] of Object.entries(out)) for (const r of taken) expect(runsOf(route).some((run) => crosses(run, r)), id).toBe(false);
      }),
      { numRuns: 1000 },
    ));

  it('never move onto a line the diagram rules', () =>
    fc.assert(
      fc.property(corridor({ min: 100, max: 200 }), fc.uniqueArray(fc.integer({ min: -5, max: 5 }), { minLength: 1, maxLength: 4 }), ({ routes, ends }, tracks) => {
        const ruled = tracks.filter((t) => t !== 0).map((t) => CHANNEL + 8 * t);
        for (const [id, route] of Object.entries(nudge(routes, ends, [], ruled))) for (const [a, b] of runsOf(route).slice(1, -1)) expect(a.y === b.y && ruled.includes(a.y), `${id} on a ruled line`).toBe(false);
      }),
      { numRuns: 1000 },
    ));

  it('never stretch a port run over the port run of an edge between other cards', () =>
    fc.assert(
      fc.property(corridor({ min: 30, max: 200 }, { face: true }), ({ routes, ends }) => {
        const out = nudge(routes, ends);
        for (const [a, b] of pairs(Object.keys(routes))) {
          if (ends[a]!.from === ends[b]!.from || ends[a]!.to === ends[b]!.to) continue;
          for (const p of portRuns(out[a]!)) for (const q of portRuns(out[b]!)) expect(sharedLength(p, q), `${a} over ${b}`).toBeLessThanOrEqual(0.5);
        }
      }),
      { numRuns: 1000 },
    ));
});

const COLUMN = 300;
const ROW = 150;
const CARD = { width: 176, height: 60 };
const sideOf = (card: Rect, p: Point) => (p.x === card.x ? 'left' : p.x === card.x + card.width ? 'right' : p.y === card.y ? 'top' : 'bottom');
const allSides = SIDES.map((side) => ({ side, cost: 0 }));
/** Cards on some cells of a 4 × 3 board, with a channel down every gutter and along every aisle. */
const board = fc
  .record({
    cells: fc.uniqueArray(fc.nat(11), { minLength: 2, maxLength: 9 }),
    requests: fc.array(fc.record({ from: fc.nat(), to: fc.nat(), tone: fc.constantFrom('', 'main', 'error'), leave: fc.constantFrom(...SIDES), enter: fc.constantFrom(...SIDES) }), { minLength: 1, maxLength: 8 }),
  })
  .map(({ cells, requests }) => {
    const nodes: Record<string, Rect> = Object.fromEntries(cells.map((c, i) => [`n${i}`, { x: (c % 4) * COLUMN + 60, y: Math.floor(c / 4) * ROW + 45, ...CARD }]));
    return {
      nodes,
      channels: { xs: [0, 1, 2, 3, 4].map((c) => c * COLUMN), ys: [0, 1, 2, 3].map((r) => r * ROW) },
      requests: requests.flatMap((r, i): RouteRequest[] => {
        const [from, to] = [`n${r.from % cells.length}`, `n${r.to % cells.length}`];
        return from === to ? [] : [{ id: `e${i}`, from, to, tone: r.tone, sources: [{ side: r.leave, cost: 0 }], targets: [{ side: r.enter, cost: 0 }] }];
      }),
    };
  });

describe('the lane router', () => {
  it('takes each edge from a port of its source to a port of its target, square to both and clear of every card', () =>
    fc.assert(
      fc.property(board, ({ nodes, channels, requests }) => {
        const out = routeEdges(nodes, requests, channels);
        const portsOf = (card: Rect) => SIDES.flatMap((side) => SLOTS.map((slot) => portPoint(card, side, slot)));
        for (const { id, from, to } of requests) {
          const route = simplify(out[id]!);
          expect(portsOf(nodes[from]!)).toContainEqual(route[0]);
          expect(portsOf(nodes[to]!)).toContainEqual(route.at(-1));
          expect(flaws(route), id).toEqual([]);
          for (const run of portRuns(route)) expect(runLength(run)).toBeGreaterThanOrEqual(STUB);
          for (const [card, r] of Object.entries(nodes)) {
            const near = runsOf(out[id]!).slice(1, -1).filter((run) => crosses(run, inflated(r, 12)));
            expect(near, `${id} by ${card}`).toEqual([]);
          }
        }
      }),
      { numRuns: 400 },
    ));

  it('keeps off the obstacles it is given', () =>
    fc.assert(
      fc.property(board, fc.array(fc.record({ x: fc.integer({ min: 0, max: 1100 }), y: fc.integer({ min: 0, max: 420 }), width: fc.integer({ min: 10, max: 50 }), height: fc.integer({ min: 8, max: 20 }) }), { minLength: 1, maxLength: 4 }), ({ nodes, channels, requests }, given) => {
        const obstacles = given.filter((o) => !Object.values(nodes).some((r) => overlaps(o, inflated(r, STUB + 4))));
        const out = routeEdges(nodes, requests, channels, obstacles);
        for (const { id } of requests) for (const o of obstacles) expect(runsOf(out[id]!).some((run) => crosses(run, o)), `${id} over an obstacle`).toBe(false);
      }),
      { numRuns: 400 },
    ));

  it('gives edges between the same two cards a port each, as long as a side has one left', () =>
    fc.assert(
      fc.property(fc.array(fc.constantFrom('', 'main', 'error'), { minLength: 2, maxLength: PORTS_PER_SIDE }), fc.boolean(), (tones, below) => {
        const nodes = { a: { x: 60, y: 45, ...CARD }, b: { x: below ? 60 : 60 + COLUMN, y: below ? 45 + ROW : 45, ...CARD } };
        const [side, facing] = below ? (['bottom', 'top'] as const) : (['right', 'left'] as const);
        const requests = tones.map((tone, i): RouteRequest => ({ id: `e${i}`, from: 'a', to: 'b', tone, sources: [{ side, cost: 0 }], targets: [{ side: facing, cost: 0 }] }));
        const out = routeEdges(nodes, requests, { xs: [0, COLUMN], ys: [0, ROW] });
        for (const end of [0, -1]) expect(new Set(requests.map((r) => JSON.stringify(out[r.id]!.at(end)))).size).toBe(requests.length);
      }),
      { numRuns: 300 },
    ));

  it('never enters a card where another edge leaves it', () =>
    fc.assert(
      fc.property(board, ({ nodes, channels, requests }) => {
        const out = routeEdges(nodes, requests, channels);
        const leaving = new Set(requests.map((r) => JSON.stringify(out[r.id]![0])));
        for (const { id } of requests) expect(leaving.has(JSON.stringify(out[id]!.at(-1))), `${id} enters where another leaves`).toBe(false);
      }),
      { numRuns: 400 },
    ));

  it('takes a self-loop round a corner of its card, by another side once the one it asks for has no port left', () =>
    fc.assert(
      fc.property(fc.integer({ min: 1, max: PORTS_PER_SIDE }), fc.array(fc.constantFrom(...SIDES), { maxLength: PORTS_PER_SIDE }), (loops, others) => {
        const nodes = { a: { x: COLUMN + 60, y: ROW + 45, ...CARD }, b: { x: 3 * COLUMN + 60, y: ROW + 45, ...CARD } };
        const requests: RouteRequest[] = [
          ...others.map((side, i) => ({ id: `into${i}`, from: 'b', to: 'a', sources: [{ side: 'left' as const, cost: 0 }], targets: [{ side, cost: 0 }] })),
          ...Array.from({ length: loops }, (_, i) => ({ id: `loop${i}`, from: 'a', to: 'a', tone: 'self', sources: [{ side: 'right' as const, cost: 0 }], targets: [{ side: 'bottom' as const, cost: 0 }] })),
        ];
        const out = routeEdges(nodes, requests, { xs: [0, COLUMN, 2 * COLUMN], ys: [0, ROW, 2 * ROW] });
        const entered = new Set(others.map((_, i) => JSON.stringify(out[`into${i}`]!.at(-1))));
        const ports = requests.slice(others.length).flatMap(({ id }) => {
          const [start, end] = [out[id]![0]!, out[id]!.at(-1)!];
          expect(sideOf(nodes.a, start), id).not.toBe(sideOf(nodes.a, end));
          return [start, end].map((p) => JSON.stringify(p));
        });
        expect(new Set(ports).size).toBe(ports.length);
        expect(ports.filter((p) => entered.has(p))).toEqual([]);
      }),
      { numRuns: 300 },
    ));

  it('leaves a boxed-in card by the right and enters the left of the other, still square', () =>
    fc.assert(
      fc.property(board, ({ nodes, channels, requests }) => {
        const everywhere = { x: -100, y: -100, width: 1500, height: 800 };
        const out = routeEdges(nodes, requests, channels, [everywhere]);
        for (const { id, from, to } of requests) {
          const route = out[id]!;
          expect([route[0], route.at(-1)]).toEqual([portPoint(nodes[from]!, 'right'), portPoint(nodes[to]!, 'left')]);
          for (const [a, b] of runsOf(route)) expect(a.x === b.x || a.y === b.y, id).toBe(true);
          for (const [a, b] of portRuns(route)) expect(a.y === b.y && Math.abs(a.x - b.x) >= STUB, id).toBe(true);
        }
      }),
      { numRuns: 200 },
    ));

  it('goes round a card by the side the diagram does not rule, though that is further', () =>
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 60 }), fc.integer({ min: 0, max: 60 }), fc.boolean(), (near, further, ruledAbove) => {
        const [above, below] = ruledAbove ? [near, near + further] : [near + further, near];
        const wall = { x: COLUMN, y: 300 - above, width: CARD.width, height: CARD.height + above + below };
        const ruled = ruledAbove ? wall.y - STUB : wall.y + wall.height + STUB;
        const at = (x: number): Rect => ({ x, y: 300, ...CARD });
        const out = routeEdges({ a: at(0), wall, b: at(2 * COLUMN) }, [{ id: 'e', from: 'a', to: 'b', sources: allSides, targets: allSides }], { xs: [], ys: [], ruled: [ruled] });
        expect(runsOf(out.e!).filter(([a, b]) => a.y === b.y && a.y === ruled)).toEqual([]);
      }),
      { numRuns: 300 },
    ));
});
