import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { pillOf } from '../src/cell-labels';
import { layoutCells, type CellLayout } from '../src/index';
import { bottom, cellsOf, contains, right, terminal } from './cells-arbitraries';
import { anyMessages, sequenceOf } from './sequence-arbitraries';

const holds = (check: (l: CellLayout) => void) =>
  fc.assert(
    fc.property(sequenceOf(anyMessages), async (d) => {
      check(await layoutCells(d, terminal));
    }),
    { numRuns: 200 },
  );
const lineOf = (l: CellLayout, id: string) => l.lifelines![id]!;

describe('a sequence in cells', () => {
  it('stands its cards in a row in draft order, each over its own lifeline, two cells apart or more', () =>
    holds((l) => {
      const cards = l.draft.nodes.map((n) => ({ card: l.nodes[n.id]!, ...lineOf(l, n.id) }));
      for (const { card, x, top } of cards) expect([x, top]).toEqual([card.x + Math.floor(card.w / 2), bottom(card) + 1]);
      cards.slice(1).forEach(({ card }, i) => {
        expect(card.x).toBeGreaterThan(right(cards[i]!.card) + 2);
      });
    }));

  it('gives each message rows of its own, in draft order, its label on the row above its arrow', () =>
    holds((l) => {
      let last = Math.max(...Object.values(l.nodes).map(bottom));
      for (const e of l.draft.edges) {
        const pts = l.edges[e.id]!;
        const label = l.labels[e.id];
        expect(label?.text).toBe(e.label);
        if (label) expect(label.y).toBe(pts[0]!.y - 1);
        expect(pts[0]!.y - 1).toBeGreaterThan(last);
        last = Math.max(...pts.map((p) => p.y));
        expect([pts[0]!.x, pts.at(-1)!.x]).toEqual([lineOf(l, e.from).x, lineOf(l, e.to).x]);
      }
      for (const n of l.draft.nodes) expect(lineOf(l, n.id).bottom).toBeGreaterThan(last);
    }));

  it('writes no label over a lifeline it does not cross, a self-call’s past its own and short of the next', () =>
    holds((l) => {
      const xs = l.draft.nodes.map((n) => lineOf(l, n.id).x);
      for (const e of l.draft.edges) {
        const label = l.labels[e.id];
        if (!label) continue;
        const pill = pillOf(label, terminal);
        const [a, b] = [lineOf(l, e.from).x, lineOf(l, e.to).x];
        const hi = a === b ? (xs.find((x) => x > a) ?? l.width) : Math.max(a, b);
        expect(pill.x, e.id).toBeGreaterThan(Math.min(a, b));
        expect(right(pill), e.id).toBeLessThan(hi);
      }
    }));

  it('fits its page', () =>
    holds((l) => {
      const page = { x: 0, y: 0, w: l.width, h: l.height };
      for (const card of Object.values(l.nodes)) expect(contains(page, card)).toBe(true);
      for (const label of Object.values(l.labels)) expect(contains(page, pillOf(label, terminal))).toBe(true);
      for (const p of Object.values(l.edges).flatMap(cellsOf)) expect(contains(page, { ...p, w: 1, h: 1 })).toBe(true);
      for (const line of Object.values(l.lifelines!)) expect(line.bottom).toBeLessThanOrEqual(l.height);
    }));
});
