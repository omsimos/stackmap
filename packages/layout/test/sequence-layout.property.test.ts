import { measureText, type DiagramDraft, type LaidOutDiagram, type Point, type Rect } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { layoutSequence, PHASE_HEAD } from '../src/sequence';
import { anyMessages, callTree, chatter, sequenceOf } from './sequence-arbitraries';

const right = (r: Rect) => r.x + r.width;
const bottom = (r: Rect) => r.y + r.height;
const isSelf = (e: DiagramDraft['edges'][number]) => e.from === e.to;
const barsAt = (l: LaidOutDiagram, participant: string, y: number) =>
  l.sequence!.activations.filter((a) => a.participant === participant && a.rect.y <= y && y <= bottom(a.rect)).map((a) => a.rect);
/** Where an arrow on row `y` meets a participant from one side: the nearest face of its bars, else its lifeline. */
const face = (l: LaidOutDiagram, participant: string, y: number, side: 'left' | 'right') => {
  const bars = barsAt(l, participant, y);
  if (!bars.length) return l.sequence!.lifelines[participant]!.x;
  return side === 'left' ? Math.min(...bars.map((b) => b.x)) : Math.max(...bars.map(right));
};
const labelBox = (text: string, at: Point): Rect => {
  const width = measureText(text, 'sans400', 11.5) + 12;
  return { x: at.x - width / 2, y: at.y - 8, width, height: 16 };
};
const boxes = (l: LaidOutDiagram) => l.draft.edges.flatMap((e) => (e.label ? [{ e, box: labelBox(e.label, l.labels![e.id]!) }] : []));

const anyDiagram = sequenceOf(anyMessages);
const longDiagram = sequenceOf(chatter);
const unlabelled = (drafts: fc.Arbitrary<DiagramDraft>) => drafts.map((d) => ({ ...d, edges: d.edges.map(({ label: _, ...e }) => e) }));
const holds = (drafts: fc.Arbitrary<DiagramDraft>, check: (l: LaidOutDiagram) => void) =>
  fc.assert(
    fc.property(drafts, (d) => {
      check(layoutSequence(d));
    }),
    { numRuns: 300 },
  );

describe('messages', () => {
  it('run level from the bar they leave to the bar they meet, on the side they come from', () =>
    holds(anyDiagram, (l) => {
      for (const e of l.draft.edges.filter((x) => !isSelf(x))) {
        const [a, b] = l.edges[e.id] as [Point, Point];
        const rightwards = l.sequence!.lifelines[e.from]!.x < l.sequence!.lifelines[e.to]!.x;
        expect(a.y, e.id).toBe(b.y);
        expect([a.x, b.x], e.id).toEqual([face(l, e.from, a.y, rightwards ? 'right' : 'left'), face(l, e.to, b.y, rightwards ? 'left' : 'right')]);
      }
    }));

  it('to oneself leave the bar and come back lower down, on the face of the bar they start', () =>
    holds(anyDiagram, (l) => {
      for (const e of l.draft.edges.filter(isSelf)) {
        const pts = l.edges[e.id]!;
        const [start, end] = [pts[0]!, pts.at(-1)!];
        expect(start.x).toBe(face(l, e.from, start.y, 'right'));
        expect(end.y).toBeGreaterThan(start.y);
        const own = barsAt(l, e.from, end.y).filter((b) => b.y > start.y);
        expect(own).toHaveLength(1);
        expect(end.x).toBe(right(own[0]!));
      }
    }));

  it('follow each other down the page in draft order', () =>
    holds(anyDiagram, (l) => {
      const rows = l.draft.edges.map((e) => l.edges[e.id]!);
      rows.slice(1).forEach((pts, i) => {
        expect(pts[0]!.y).toBeGreaterThan(rows[i]!.at(-1)!.y);
      });
    }));
});

it('a self-call’s bar lies along the bar it steps out from, never past its end', () =>
  holds(anyDiagram, (l) => {
    const bars = l.sequence!.activations;
    for (const e of l.draft.edges.filter(isSelf)) {
      const loopEnd = l.edges[e.id]!.at(-1)!;
      const own = bars.find((b) => b.participant === e.from && right(b.rect) === loopEnd.x && b.rect.y > l.edges[e.id]![0]!.y && b.rect.y <= loopEnd.y)!;
      const under = bars.filter((b) => b.participant === e.from && b.depth === own.depth - 1 && b.rect.y <= own.rect.y && bottom(b.rect) >= bottom(own.rect));
      expect(under, e.id).toHaveLength(own.depth ? 1 : 0);
    }
  }));

describe('labels', () => {
  it('sit above their own arrow, clear of the one before it and of each other', () =>
    holds(anyDiagram, (l) => {
      const rows = l.draft.edges.map((e) => l.edges[e.id]!);
      for (const { e, box } of boxes(l)) {
        const row = l.draft.edges.indexOf(e);
        if (!isSelf(e)) expect(bottom(box), e.id).toBeLessThan(rows[row]![0]!.y);
        if (row > 0) expect(box.y, e.id).toBeGreaterThan(rows[row - 1]!.at(-1)!.y);
      }
      const placed = boxes(l).map((b) => b.box);
      placed.slice(1).forEach((box, i) => {
        expect(box.y).toBeGreaterThanOrEqual(bottom(placed[i]!));
      });
    }));

  it.each([
    ['a program’s calls', sequenceOf(callTree)],
    ['any messages', anyDiagram],
    ['calls that nest ever deeper', longDiagram],
  ])('of %s fit between the ends of their arrow, or between a loop and the next lifeline', (_, drafts) =>
    holds(drafts, (l) => {
      const { lifelines } = l.sequence!;
      const next = (id: string) => l.draft.nodes[l.draft.nodes.findIndex((n) => n.id === id) + 1]?.id;
      for (const { e, box } of boxes(l)) {
        const xs = l.edges[e.id]!.map((p) => p.x);
        const beside = next(e.from);
        const [lo, hi] = isSelf(e) ? [Math.max(...xs), beside ? face(l, beside, box.y, 'left') : l.bounds.width] : [Math.min(...xs), Math.max(...xs)];
        expect(box.x, e.id).toBeGreaterThan(lo);
        expect(right(box), e.id).toBeLessThan(hi);
        if (!isSelf(e)) expect(Math.sign(xs[1]! - xs[0]!), e.id).toBe(Math.sign(lifelines[e.to]!.x - lifelines[e.from]!.x));
      }
    }),
  );
});

describe('bars and loops', () => {
  it('stay clear of the next lifeline, however deep the calls nest', () =>
    holds(unlabelled(longDiagram), (l) => {
      l.draft.nodes.slice(0, -1).forEach((n, i) => {
        const next = l.sequence!.lifelines[l.draft.nodes[i + 1]!.id]!.x;
        const loops = l.draft.edges.filter((e) => isSelf(e) && e.from === n.id).flatMap((e) => l.edges[e.id]!.map((p) => p.x));
        const bars = l.sequence!.activations.filter((a) => a.participant === n.id).map((a) => right(a.rect));
        expect(Math.max(0, ...loops, ...bars), n.id).toBeLessThan(next - 5);
      });
    }));
});

describe('lifelines', () => {
  it('run in draft order from under the middle of each card to past the last message, a card’s width and more apart', () =>
    holds(anyDiagram, (l) => {
      const last = Math.max(...Object.values(l.edges).flatMap((pts) => pts.map((p) => p.y)));
      const lines = l.draft.nodes.map((n) => ({ card: l.nodes[n.id]!, ...l.sequence!.lifelines[n.id]! }));
      for (const { card, x, top, bottom: end } of lines) {
        expect(x).toBeCloseTo(card.x + card.width / 2, 1);
        expect(top).toBe(bottom(card));
        expect(top).toBe(lines[0]!.top);
        expect(end).toBeGreaterThan(last);
      }
      lines.slice(1).forEach((line, i) => {
        expect(line.card.x).toBeGreaterThanOrEqual(right(lines[i]!.card) + 40);
      });
    }));
});

describe('phases', () => {
  it('cover their own messages with room for a title above, and nobody else’s', () =>
    holds(anyDiagram, (l) => {
      for (const p of l.draft.phases ?? []) {
        const band = l.phases![p.id]!;
        for (const e of l.draft.edges) {
          const ys = l.edges[e.id]!.map((pt) => pt.y);
          const inside = Math.min(...ys) > band.y + PHASE_HEAD && Math.max(...ys) < bottom(band);
          const outside = Math.max(...ys) < band.y || Math.min(...ys) > bottom(band);
          expect(p.edges!.includes(e.id) ? inside : outside, `${e.id} in ${p.id}`).toBe(true);
        }
        for (const { e, box } of boxes(l).filter((b) => p.edges!.includes(b.e.id))) expect(box.y, e.id).toBeGreaterThanOrEqual(band.y + PHASE_HEAD);
      }
    }));
});

it.each([
  ['any messages', anyDiagram],
  ['calls that nest ever deeper', longDiagram],
])('nothing is drawn outside the page: %s', (_, drafts) =>
  holds(drafts, (l) => {
    const rects = [...Object.values(l.nodes), ...Object.values(l.phases ?? {}), ...l.sequence!.activations.map((a) => a.rect), ...boxes(l).map((b) => b.box)];
    const points = [...Object.values(l.edges).flat(), ...Object.values(l.sequence!.lifelines).flatMap((s) => [{ x: s.x, y: s.top }, { x: s.x, y: s.bottom }])];
    for (const r of [...rects, ...points.map((p) => ({ ...p, width: 0, height: 0 }))]) {
      expect(Math.min(r.x, r.y)).toBeGreaterThanOrEqual(0);
      expect(right(r)).toBeLessThanOrEqual(l.bounds.width);
      expect(bottom(r)).toBeLessThanOrEqual(l.bounds.height);
    }
  }),
);

it('names change nothing: the same diagram under other ids has the same layout', async () => {
  await fc.assert(
    fc.property(anyDiagram, (d) => {
      const as = (id: string) => `x-${[...id].reverse().join('')}`;
      const renamed: DiagramDraft = {
        ...d,
        nodes: d.nodes.map((n) => ({ ...n, id: as(n.id) })),
        edges: d.edges.map((e) => ({ ...e, from: as(e.from), to: as(e.to) })),
      };
      const [one, two] = [layoutSequence(d), layoutSequence(renamed)];
      expect(two.edges).toEqual(one.edges);
      expect(two.labels).toEqual(one.labels);
      expect(two.nodes).toEqual(Object.fromEntries(Object.entries(one.nodes).map(([id, r]) => [as(id), r])));
      expect(two.sequence!.activations).toEqual(one.sequence!.activations.map((a) => ({ ...a, participant: as(a.participant) })));
    }),
  );
});
