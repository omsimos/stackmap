import * as fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { layoutCells, type CellLayout, type CellPoint, type TextMetrics } from '@stackmap/layout';
import { paletteFor } from '../../src/view/palette';
import { printable } from '../../src/view/printable';
import { NO_FOCUS, rasterize, rasterText, type Focus, type Raster } from '../../src/view/raster';
import { graph, text } from '../arbitraries';
import { CONTROL } from './hostile';
import { node24 } from './node24';

const at = (min: number, max: number) => fc.integer({ min, max });

describe.skipIf(!node24)('rasterize', () => {
  const dark = paletteFor('dark');
  let metrics: TextMetrics;
  beforeAll(async () => {
    ({ tuiMetrics: metrics } = await import('../../src/view/metrics'));
  });

  /** Each row is exactly as wide as the raster, and holds nothing a terminal would act on. */
  function expectWellFormed({ w, h, ch, st }: Raster) {
    expect([ch.length, st.length]).toEqual([w * h, w * h]);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; ) {
        const width = metrics.width(ch[y * w + x]!);
        expect(width).toBeGreaterThan(0);
        expect(ch.slice(y * w + x + 1, y * w + x + width)).toEqual(Array(width - 1).fill(''));
        expect(x + width).toBeLessThanOrEqual(w);
        x += width;
      }
    expect(ch.join('')).not.toMatch(CONTROL);
  }

  /** What stands in the raster from (x, y) on, over `columns` columns. */
  const textAt = ({ w, ch }: Raster, x: number, y: number, columns: number) => ch.slice(y * w + x, y * w + x + columns).join('');

  const focusOn = (draft: DiagramDraft, nodes: boolean[], edges: boolean[]): Focus => ({
    nodes: new Set(draft.nodes.filter((_, i) => nodes[i]).map((n) => n.id)),
    edges: new Set(draft.edges.filter((_, i) => edges[i]).map((e) => e.id)),
    selected: draft.nodes.find((_, i) => nodes[i])?.id ?? null,
  });

  it('fills its cells exactly, writes every label whole, and draws the same characters whatever is in focus', async () => {
    await fc.assert(
      fc.asyncProperty(graph({ controls: true }), fc.array(fc.boolean(), { maxLength: 6 }), fc.array(fc.boolean(), { maxLength: 9 }), async (draft, nodes, edges) => {
        const layout = await layoutCells(draft, metrics);
        const r = rasterize(layout, dark, NO_FOCUS, metrics);
        expectWellFormed(r);
        for (const label of Object.values(layout.labels)) {
          const shown = printable(label.text);
          expect(textAt(r, label.x, label.y, metrics.width(shown))).toBe(shown);
        }
        for (const n of draft.nodes) {
          const card = layout.nodes[n.id]!;
          const title = metrics.truncate(printable(n.card.title), card.w - 4);
          expect(textAt(r, card.x + 2, card.y + 1, metrics.width(title))).toBe(title);
        }
        const focus = focusOn(draft, nodes, edges);
        const focused = rasterize(layout, dark, focus, metrics);
        expect(focused.ch).toEqual(r.ch);
        for (const n of draft.nodes) {
          const card = layout.nodes[n.id]!;
          expect(focused.st[card.y * r.w + card.x]?.dim === true).toBe(!focus.nodes!.has(n.id));
        }
      }),
      { numRuns: 60 },
    );
  });

  /** Any layout, not only those layoutCells makes: cards, bands and lines overlap and run off the grid; text starts at `left` or later. */
  const layoutFrom = (left: number): fc.Arbitrary<CellLayout> =>
    fc.record({ w: at(1, 40), h: at(1, 16), draft: graph({ controls: true }) }).chain(({ w, h, draft }) => {
      const point = fc.record({ x: at(-4, w + 4), y: at(-4, h + 4) });
      const rect = fc.record({ x: at(left, w), y: at(-3, h), w: at(1, 20), h: at(1, 6) });
      const label = fc.record({ x: at(left + 1, w + 1), y: at(-2, h), text: text({ controls: true }) });
      const each = <T>(ids: string[], value: fc.Arbitrary<T>) =>
        fc.array(value, { minLength: ids.length, maxLength: ids.length }).map((all) => Object.fromEntries(ids.map((id, i) => [id, all[i]!])));
      const route = fc.array(point, { maxLength: 4 }).map((corners) => corners.flatMap((p, i): CellPoint[] => (i ? [{ x: p.x, y: corners[i - 1]!.y }, p] : [p])));
      const edges = draft.edges.map((e) => e.id);
      return fc.record({
        draft: fc.constant(draft),
        width: fc.constant(w),
        height: fc.constant(h),
        nodes: each(draft.nodes.map((n) => n.id), rect),
        groups: each((draft.groups ?? []).map((g) => g.id), rect),
        edges: each(edges, route),
        labels: each(edges, label),
        stages: each(['s0'], label),
      });
    });

  it('stays inside its bounds and shows no control character, for any layout', async () => {
    await fc.assert(
      fc.property(layoutFrom(-6), (layout) => {
        const r = rasterize(layout, dark, NO_FOCUS, metrics);
        expect([r.w, r.h, r.ch.length, r.st.length]).toEqual([layout.width, layout.height, layout.width * layout.height, layout.width * layout.height]);
        expect(r.ch.join('')).not.toMatch(CONTROL);
        expect(rasterText(r).split('\n')).toHaveLength(layout.height + 1);
      }),
      { numRuns: 300 },
    );
  });

  it('never leaves half a wide character, however cards, lines and text overlap', async () => {
    await fc.assert(
      fc.property(layoutFrom(-6), (layout) => {
        expectWellFormed(rasterize(layout, dark, NO_FOCUS, metrics));
      }),
      { numRuns: 300 },
    );
  });

  it('keeps group titles, stage titles and edge labels whole wherever lines run', async () => {
    const [w, h] = [40, 14];
    const point = fc.record({ x: at(0, w - 1), y: at(0, h - 1) });
    const route = fc.tuple(point, point, point).map(([a, b, c]) => [a, { x: b.x, y: a.y }, b, { x: c.x, y: b.y }, c]);
    await fc.assert(
      fc.property(fc.array(route, { minLength: 1, maxLength: 6 }), text(), text(), text(), (routes, group, stage, label) => {
        const ids = routes.map((_, i) => `e${i}`);
        const layout: CellLayout = {
          draft: {
            kind: 'architecture',
            title: 't',
            nodes: [],
            groups: [{ id: 'g', label: group }],
            edges: ids.map((id) => ({ id, from: 'a', to: 'b' })),
          },
          width: w,
          height: h,
          nodes: {},
          groups: { g: { x: 1, y: 2, w: 36, h: 9 } },
          edges: Object.fromEntries(ids.map((id, i) => [id, routes[i]!])),
          labels: { e0: { x: 5, y: 5, text: label } },
          stages: { s: { x: 5, y: 7, text: stage } },
        };
        const r = rasterize(layout, dark, NO_FOCUS, metrics);
        const title = metrics.truncate(` ${group} `, 32);
        expect(textAt(r, 3, 2, metrics.width(title))).toBe(title);
        for (const { x, y, text: written } of [layout.labels.e0!, layout.stages.s!]) expect(textAt(r, x - 1, y, metrics.width(written) + 2)).toBe(` ${written} `);
      }),
      { numRuns: 300 },
    );
  });
});
