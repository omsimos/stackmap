import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Rect } from '@stackmap/core';
import { connected, type Ends } from './draft.arbitrary';
import { buildGraph, neighbourInDirection, reachable, routeBetween, type Direction } from './graph';

const routed = connected.chain((g) => fc.record({ g: fc.constant(g), a: fc.constantFrom(...g.ids), b: fc.constantFrom(...g.ids) }));

/** Everything a walk along `edges` reaches from `start`. */
const closure = (edges: Ends[], start: string) => {
  const seen = new Set([start]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const e of edges) if (seen.has(e.from) && !seen.has(e.to)) grew = !!seen.add(e.to);
  }
  return seen;
};
const backwards = (edges: Ends[]) => edges.map((e) => ({ ...e, from: e.to, to: e.from }));

/** Whether a walk a → b crosses `via`, leaving a only at its start and reaching b only at its end. */
const isBetween = (edges: Ends[], a: string, b: string, via: Ends) => {
  const seen = new Set<string>();
  const queue: [string, boolean][] = [[a, false]];
  while (queue.length) {
    const [at, crossed] = queue.pop()!;
    if (at === b) {
      if (crossed) return true;
      continue;
    }
    for (const e of edges) {
      if (e.from !== at || e.to === a) continue;
      const next: [string, boolean] = [e.to, crossed || e.id === via.id];
      if (seen.has(next.join())) continue;
      seen.add(next.join());
      queue.push(next);
    }
  }
  return false;
};

const hops = (edges: Ends[], a: string, b: string) => {
  let reached = new Set([a]);
  for (let n = 0; n <= edges.length; n++) {
    if (reached.has(b)) return n;
    reached = new Set([...reached, ...edges.filter((e) => reached.has(e.from)).map((e) => e.to)]);
  }
  return Infinity;
};

/** Every chain of ever later messages from a to b that meets a only at its start and b only at its end, as edge lists. */
const chains = (edges: Ends[], a: string, b: string): Ends[][] => {
  const found: Ends[][] = [];
  const grow = (chain: Ends[], at: string, from: number) => {
    if (at === b) return void found.push(chain);
    edges.forEach((e, t) => {
      if (t >= from && e.from === at && e.from !== e.to && e.to !== a) grow([...chain, e], e.to, t + 1);
    });
  };
  if (a !== b) grow([], a, 0);
  return found;
};

describe('reachable', () => {
  it('is exactly what leads to a node and what it leads to, with the connections walked on the way', () =>
    fc.assert(
      fc.property(routed, ({ g, a }) => {
        const down = closure(g.edges, a);
        const up = closure(backwards(g.edges), a);
        const r = reachable(buildGraph(g.ids, g.edges), a);
        expect(r.nodes).toEqual(new Set([...down, ...up]));
        expect(r.edges).toEqual(new Set(g.edges.filter((e) => down.has(e.from) || up.has(e.to)).map((e) => e.id)));
      }),
      { numRuns: 500 },
    ));
});

describe('buildGraph', () => {
  it('indexes each connection once at each end, in authored order, and leaves out the ones with an unknown end', () =>
    fc.assert(
      fc.property(connected, fc.subarray(['n0', 'n1', 'n2', 'n3', 'n4', 'n5']), ({ edges }, ids) => {
        const known = edges.filter((e) => ids.includes(e.from) && ids.includes(e.to));
        const g = buildGraph(ids, edges);
        expect(g.order).toEqual(known.map((e) => e.id));
        for (const id of ids) {
          expect(g.out.get(id)).toEqual(known.filter((e) => e.from === id).map((e) => e.id));
          expect(g.in.get(id)).toEqual(known.filter((e) => e.to === id).map((e) => e.id));
        }
      }),
    ));
});

describe('a route', () => {
  it('holds a connection exactly when it lies between the ends, on a walk that meets each end once', () =>
    fc.assert(
      fc.property(routed, ({ g, a, b }) => {
        const route = routeBetween(buildGraph(g.ids, g.edges), a, b);
        if (!route) return;
        const calls = g.edges.filter((e) => e.kind !== 'return');
        const usable = hops(calls, route.from, route.to) < Infinity ? calls : g.edges;
        const between = usable.filter((e) => isBetween(usable, route.from, route.to, e));
        expect([...route.edges].sort()).toEqual(between.map((e) => e.id).sort());
        expect(route.nodes).toEqual(new Set([route.from, route.to, ...between.flatMap((e) => [e.from, e.to])]));
      }),
      { numRuns: 1000 },
    ));

  it('exists whenever connections lead from one end to the other, forwards first, and replies count only as a last resort', () =>
    fc.assert(
      fc.property(routed, ({ g, a, b }) => {
        const calls = g.edges.filter((e) => e.kind !== 'return');
        const leads = (edges: Ends[], x: string, y: string) => a !== b && hops(edges, x, y) < Infinity;
        const expected = [
          { edges: calls, reversed: false },
          { edges: calls, reversed: true },
          { edges: g.edges, reversed: false },
          { edges: g.edges, reversed: true },
        ].find((t) => (t.reversed ? leads(t.edges, b, a) : leads(t.edges, a, b)));
        const route = routeBetween(buildGraph(g.ids, g.edges), a, b);
        expect(route?.reversed).toBe(expected?.reversed);
        if (route && expected!.edges === calls) expect(g.edges.filter((e) => route.edges.has(e.id) && e.kind === 'return')).toEqual([]);
      }),
      { numRuns: 1000 },
    ));

  it('takes a shortest path, along lit connections, end to end', () =>
    fc.assert(
      fc.property(routed, ({ g, a, b }) => {
        const route = routeBetween(buildGraph(g.ids, g.edges), a, b);
        if (!route) return;
        const steps = route.steps.map((id) => g.edges.find((e) => e.id === id)!);
        expect(steps.map((e) => e.from)).toEqual([route.from, ...steps.slice(0, -1).map((e) => e.to)]);
        expect(steps.at(-1)!.to).toBe(route.to);
        expect(steps.every((e) => route.edges.has(e.id))).toBe(true);
        const calls = g.edges.filter((e) => e.kind !== 'return');
        expect(steps.length).toBe(Math.min(hops(calls, route.from, route.to), steps.some((e) => e.kind === 'return') ? hops(g.edges, route.from, route.to) : Infinity));
      }),
      { numRuns: 1000 },
    ));
});

describe('a sequence’s route', () => {
  const timed = (g: { ids: string[]; edges: Ends[] }) => buildGraph(g.ids, g.edges, { timed: true });

  it('exists exactly when ever later messages lead from one end to the other, and its steps arrive first', () =>
    fc.assert(
      fc.property(routed, ({ g, a, b }) => {
        const route = routeBetween(timed(g), a, b);
        const [there, back] = [chains(g.edges, a, b), chains(g.edges, b, a)];
        expect(route?.reversed).toBe(there.length ? false : back.length ? true : undefined);
        if (!route) return;
        const at = (id: string) => g.edges.findIndex((e) => e.id === id);
        const times = route.steps.map(at);
        const steps = times.map((t) => g.edges[t]!);
        expect(times).toEqual([...new Set(times)].sort((x, y) => x - y));
        expect(steps.map((e) => e.from)).toEqual([route.from, ...steps.slice(0, -1).map((e) => e.to)]);
        expect(steps.at(-1)!.to).toBe(route.to);
        expect(times.at(-1)).toBe(Math.min(...(route.reversed ? back : there).map((c) => at(c.at(-1)!.id))));
      }),
      { numRuns: 500 },
    ));

  it('holds a message exactly when it lies between the ends, on a chain that meets each end once', () =>
    fc.assert(
      fc.property(routed, ({ g, a, b }) => {
        const route = routeBetween(timed(g), a, b);
        if (!route) return;
        const between = chains(g.edges, route.from, route.to).flat();
        expect(route.edges).toEqual(new Set(between.map((e) => e.id)));
        expect(route.nodes).toEqual(new Set(between.flatMap((e) => [e.from, e.to])));
      }),
      { numRuns: 1000 },
    ));
});

describe('neighbourInDirection', () => {
  const directions: Direction[] = ['up', 'down', 'left', 'right'];
  const side = fc.integer({ min: 0, max: 900 });
  const rects: fc.Arbitrary<Record<string, Rect>> = fc
    .array(fc.record({ x: side, y: side, width: fc.integer({ min: 1, max: 300 }), height: fc.integer({ min: 1, max: 200 }) }), { minLength: 1, maxLength: 8 })
    .map((list) => Object.fromEntries(list.map((r, i) => [`c${i}`, r])));
  const toward = (from: Rect, to: Rect, d: Direction) => {
    const dx = to.x + to.width / 2 - (from.x + from.width / 2);
    const dy = to.y + to.height / 2 - (from.y + from.height / 2);
    return { left: -dx, right: dx, up: -dy, down: dy }[d];
  };

  it('moves to a card in the pressed direction whenever one lies there, so an arrow never moves backwards or gets stuck', () =>
    fc.assert(
      fc.property(rects, fc.constantFrom(...directions), (all, d) => {
        const to = neighbourInDirection(all, 'c0', d);
        const ahead = Object.keys(all).filter((id) => toward(all.c0!, all[id]!, d) > 0);
        if (to === undefined) expect(ahead).toEqual([]);
        else expect(ahead).toContain(to);
      }),
      { numRuns: 500 },
    ));

  it('leads from any card to every other, one arrow at a time', () => {
    // On a coarse grid many cards line up or lie equally far away.
    const cell = fc.integer({ min: 0, max: 5 });
    const placed = fc.oneof(fc.tuple(side, side), fc.tuple(cell, cell));
    const apart = fc
      .uniqueArray(placed, { minLength: 1, maxLength: 25, size: 'max', selector: String })
      .map((list) => Object.fromEntries(list.map(([x, y], i) => [`c${i}`, { x, y, width: 240, height: 80 }])));
    return fc.assert(
      fc.property(apart, (all) => {
        const ids = Object.keys(all);
        const moves = new Map(ids.map((id) => [id, directions.map((d) => neighbourInDirection(all, id, d) ?? id)]));
        for (const start of ids) {
          const reached = new Set([start]);
          for (const at of reached) for (const to of moves.get(at)!) reached.add(to);
          expect(ids.filter((id) => !reached.has(id))).toEqual([]);
        }
      }),
      { numRuns: 2000 },
    );
  });
});
