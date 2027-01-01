import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { measureText, type Point, type Rect } from '@stackmap/core';
import { laidOut, maybe } from './diagram.arbitrary';
import { AXIS_LABEL, EDGE_RADIUS, toScene, type Scene, type SceneEdge } from './scene';

const EPS = 1e-6;
const holds = (outer: Rect, r: Rect) =>
  r.x >= outer.x - EPS && r.y >= outer.y - EPS && r.x + r.width <= outer.x + outer.width + EPS && r.y + r.height <= outer.y + outer.height + EPS;
const flat = ['architecture', 'dataflow', 'workflow', 'lifecycle', 'database'] as const;

interface Run {
  vertical: boolean;
  at: number;
  lo: number;
  hi: number;
}
const runsOf = (points: Point[]): Run[] =>
  points.slice(1).map((q, i) => {
    const p = points[i]!;
    return p.x === q.x
      ? { vertical: true, at: p.x, lo: Math.min(p.y, q.y), hi: Math.max(p.y, q.y) }
      : { vertical: false, at: p.y, lo: Math.min(p.x, q.x), hi: Math.max(p.x, q.x) };
  });
const near = (a: number, b: number) => Math.abs(a - b) <= 0.01;
const within = (v: number, r: Run) => v >= r.lo - 0.01 && v <= r.hi + 0.01;
const through = (e: SceneEdge, g: { x: number; y: number }, vertical: boolean, clear = 0) =>
  runsOf(e.points).some((r) => {
    const [at, along] = vertical ? [g.x, g.y] : [g.y, g.x];
    return r.vertical === vertical && r.at === at && along > r.lo + clear && along < r.hi - clear;
  });
const bendsAt = (s: Scene, x: number, y: number) => s.edges.some((e) => e.points.some((p) => p.x === x && p.y === y));

/** A label as SceneLayers draws it. */
const labelBox = (s: Scene, e: SceneEdge): Rect => {
  const [width, height] = s.labelStyle === 'text' ? [measureText(e.label!, 'sans400', 11.5) + 12, 16] : [measureText(e.label!, 'sans400', 11) + 16, 20];
  return { x: e.mid!.x - width / 2, y: e.mid!.y - height / 2, width, height };
};
const wideText = fc.string({ unit: fc.constantFrom(...'WMmw@%&NOCAG05漢あПщعक👍🇯½—'), minLength: 1, maxLength: 40 });

describe('the scene', () => {
  it('a frame is painted after every frame it sits in', () =>
    fc.assert(
      fc.property(laidOut(flat), (d) => {
        const order = toScene(d).frames.map((f) => f.id);
        for (const g of d.draft.groups ?? []) {
          expect(order).toContain(g.id);
          if (g.parent) expect(order.indexOf(g.parent)).toBeLessThan(order.indexOf(g.id));
        }
      }),
    ));

  it('a group the lane layout left out as empty gets no frame, whatever its id', () =>
    fc.assert(
      fc.property(laidOut(['workflow', 'lifecycle']), fc.constantFrom('empty', 'constructor'), (d, id) => {
        const groups = [...(d.draft.groups ?? []), { id, label: 'Empty' }];
        expect(toScene({ ...d, draft: { ...d.draft, groups } })).toEqual(toScene(d));
      }),
    ));

  it('what Fit frames holds every card, frame, lane, phase, lifeline, time mark and edge label', () =>
    fc.assert(
      fc.property(laidOut(), maybe(wideText), (d, wide) => {
        const s = toScene(wide ? { ...d, draft: { ...d.draft, edges: d.draft.edges.map((e) => ({ ...e, label: wide })) } } : d);
        const boxes: Rect[] = [
          ...s.cards.map((c) => c.rect),
          ...s.frames.map((f) => f.rect),
          ...s.lanes.map((l) => l.rect),
          ...s.phases.map((p) => p.rect),
          ...(s.axis?.ticks.map((t) => ({ x: t.x, y: s.axis!.top - AXIS_LABEL.above, width: 0, height: s.axis!.bottom - s.axis!.top })) ?? []),
          ...s.lifelines.map((l) => ({ x: l.x, y: l.top, width: 0, height: l.bottom - l.top })),
          ...s.edges.flatMap((e) => (e.label ? [labelBox(s, e)] : [])),
        ];
        for (const box of boxes) expect(holds(s.content, box)).toBe(true);
      }),
      { numRuns: 300 },
    ));

  it('there is a dot, in the card’s own colour, exactly where an edge meets a card; a sequence, tables and spans have none', () =>
    fc.assert(
      fc.property(laidOut(), (d) => {
        const s = toScene(d);
        const key = (node: string, p: Point) => `${node}@${p.x},${p.y}`;
        const met = ['sequence', 'database', 'waterfall'].includes(d.draft.kind) ? [] : s.edges.flatMap((e) => [key(e.from, e.points[0]!), key(e.to, e.points.at(-1)!)]);
        expect(s.handles.map((h) => key(h.node, h.at)).sort()).toEqual([...new Set(met)].sort());
        for (const h of s.handles) expect(h.type).toBe(d.draft.nodes.find((n) => n.id === h.node)!.type);
      }),
    ));

  it('only a success or failure that nothing leaves is an end state', () =>
    fc.assert(
      fc.property(laidOut(['lifecycle']), (d) => {
        for (const c of toScene(d).cards) {
          const leaves = d.draft.edges.some((e) => e.from === c.node.id && e.to !== c.node.id);
          expect(c.final).toBe(['success', 'failure'].includes(c.node.type) && !leaves);
        }
      }),
      { numRuns: 300 },
    ));

  it('a label the layout did not place sits on its own line', () =>
    fc.assert(
      fc.property(laidOut(), (d) => {
        for (const e of toScene(d).edges) {
          expect(!!e.mid).toBe(!!e.label);
          if (!e.mid) continue;
          const { x, y } = e.mid;
          expect(runsOf(e.points).some((r) => (r.vertical ? near(x, r.at) && within(y, r) : near(y, r.at) && within(x, r)))).toBe(true);
        }
      }),
    ));
});

describe('crossings', () => {
  it('a line breaks only under a line that really passes over it, away from corners', () =>
    fc.assert(
      fc.property(laidOut(flat), (d) => {
        const s = toScene(d);
        const byId = new Map(s.edges.map((e) => [e.id, e]));
        for (const e of s.edges) {
          for (const g of e.gaps) {
            expect(g.over.length).toBeGreaterThan(0);
            expect(g.over).not.toContain(e.id);
            expect(bendsAt(s, g.x, g.y)).toBe(false);
            expect(through(e, g, g.vertical)).toBe(true);
            for (const o of g.over) expect(through(byId.get(o)!, g, !g.vertical)).toBe(true);
          }
        }
      }),
    ));

  it('where two lines cross clear of their corners exactly one of them breaks, never the more prominent', () =>
    fc.assert(
      fc.property(laidOut(flat), (d) => {
        const s = toScene(d);
        const weight = (e: SceneEdge) => (e.tone === 'main' ? 2 : e.tone ? 1 : 0);
        const clear = EDGE_RADIUS + 4;
        for (const [i, a] of s.edges.entries()) {
          for (const b of s.edges.slice(i + 1)) {
            for (const r of runsOf(a.points)) {
              for (const q of runsOf(b.points)) {
                if (r.vertical === q.vertical) continue;
                const [v, h] = r.vertical ? [r, q] : [q, r];
                const p = { x: v.at, y: h.at };
                const [up, across] = r.vertical ? [a, b] : [b, a];
                if (bendsAt(s, p.x, p.y) || !through(up, p, true, clear) || !through(across, p, false, clear)) continue;
                const broken = [a, b].filter((e) => e.gaps.some((g) => g.x === p.x && g.y === p.y));
                expect(broken).toHaveLength(1);
                const whole = broken[0] === a ? b : a;
                const bundle = [whole, ...s.edges.filter((e) => e !== whole && through(e, p, whole === up))];
                expect(Math.max(...bundle.map(weight))).toBeGreaterThanOrEqual(weight(broken[0]!));
              }
            }
          }
        }
      }),
    ));
});
