import { describe, expect, it } from 'vitest';
import { compareDiagrams, SPAN, type DiagramDraft, type Rect } from '@stackmap/core';
import { layoutComparison, layoutDiagram } from '../src/index';
import { COMPARISONS } from '@stackmap/core/comparisons';
import { checkoutTrace } from '@stackmap/core/gallery';

const end = (r: Rect) => r.x + r.width;
const one = (start: number, duration: number): DiagramDraft => ({ kind: 'waterfall', title: 't', nodes: [{ id: 'a', type: 'service', start, duration, card: { title: 'a' } }], edges: [] });

describe('a waterfall', () => {
  it('puts every span in its own row, as wide as the others, and its bar on one scale', async () => {
    const { nodes, waterfall, bounds } = await layoutDiagram(checkoutTrace);
    const rows = Object.values(nodes).sort((a, b) => a.y - b.y);
    expect(new Set(rows.map((r) => `${r.x} ${r.width}`)).size).toBe(1);
    rows.slice(1).forEach((r, i) => expect(r.y).toBeGreaterThanOrEqual(rows[i]!.y + SPAN.height));
    const zero = waterfall!.axis.ticks[0]!.x;
    const { bar } = waterfall!.spans.request!;
    const scale = bar.width / 1240;
    for (const n of checkoutTrace.nodes) {
      const own = waterfall!.spans[n.id]!.bar;
      expect(own.x).toBeCloseTo(zero + n.start! * scale, 0);
      if (n.duration! > 20) expect(own.width).toBeCloseTo(n.duration! * scale, 0);
      expect(own.y).toBeGreaterThanOrEqual(nodes[n.id]!.y);
      expect(end(own)).toBeLessThan(waterfall!.spans[n.id]!.label);
      expect(waterfall!.spans[n.id]!.label).toBeLessThan(end(nodes[n.id]!));
    }
    for (const r of rows) expect(end(r)).toBeLessThan(bounds.width);
  });

  it('leads each edge from the icon of the span that starts to the one it starts', async () => {
    const { nodes, edges, waterfall } = await layoutDiagram(checkoutTrace);
    for (const e of checkoutTrace.edges) {
      const [from, corner, to] = edges[e.id]!;
      expect([from!.x, corner!.y]).toEqual([corner!.x, to!.y]);
      expect(from!.y).toBeLessThan(nodes[e.to]!.y);
      expect(to!.x - from!.x).toBe(SPAN.indent - SPAN.tile / 2);
      expect(waterfall!.spans[e.to]!.depth).toBe(waterfall!.spans[e.from]!.depth + 1);
    }
  });

  it('draws a span of no length, and a diagram of nothing else', async () => {
    for (const d of [one(0, 0), one(5, 0)]) {
      const { bar } = (await layoutDiagram(d)).waterfall!.spans.a!;
      expect(bar.width).toBeGreaterThan(0);
      expect(Number.isFinite(bar.x)).toBe(true);
    }
    expect((await layoutDiagram(one(0, 0))).waterfall!.axis.ticks.map((t) => t.label)).toEqual(['0 ms']);
  });

  it('is the same every time', async () => expect(await layoutDiagram(checkoutTrace)).toEqual(await layoutDiagram(structuredClone(checkoutTrace))));
});

describe('a comparison of waterfalls', () => {
  it('draws where a span ran before on the same scale, and its time clear of both bars', async () => {
    const [before, after] = COMPARISONS['checkout-trace-change'];
    const { nodes, waterfall } = await layoutComparison(compareDiagrams(before, after));
    const { bar, was, label } = waterfall!.spans.request!;
    expect(was!.x).toBe(bar.x);
    expect(was!.width / bar.width).toBeCloseTo(1240 / 860, 2);
    expect(label).toBeGreaterThan(end(was!));
    const moved = waterfall!.spans.stock!;
    expect(moved.label).toBeLessThan(moved.was!.x);
    expect(waterfall!.spans.cart!.was).toBeUndefined();
    for (const [id, s] of Object.entries(waterfall!.spans)) expect(end(s.was ?? s.bar)).toBeLessThan(end(nodes[id]!));
  });
});
