import { beforeAll, describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { GALLERY } from '@stackmap/core/gallery';
import { commerceApi, groupedPlatform } from '@stackmap/core/samples';
import { layoutCells, type CellLayout, type TextMetrics } from '@stackmap/layout';
import { paletteFor } from '../../src/view/palette';
import { NO_FOCUS, rasterize, rasterText, type Raster } from '../../src/view/raster';
import { CONTROL, hostile, OSC52_SHOWN } from './hostile';
import { node24 } from './node24';

const DRAWN_KINDS = new Set(['architecture', 'dataflow', 'sequence']);
const samples: [string, DiagramDraft][] = [
  ['commerce-api', commerceApi],
  ['grouped-platform', groupedPlatform],
  ...Object.entries(GALLERY).filter(([, d]) => DRAWN_KINDS.has(d.kind)),
];
const dark = paletteFor('dark');
const cellAt = (r: Raster, x: number, y: number) => y * r.w + x;

describe.skipIf(!node24)('rasterize', () => {
  let metrics: TextMetrics;
  beforeAll(async () => {
    ({ tuiMetrics: metrics } = await import('../../src/view/metrics'));
  });
  const print = async (draft: DiagramDraft) => rasterText(rasterize(await layoutCells(draft, metrics), dark, NO_FOCUS, metrics));

  it.each(samples)('prints %s', async (name, draft) => {
    const text = await print(draft);
    await expect(text).toMatchFileSnapshot(`__snapshots__/${name}.txt`);
    expect(text).not.toMatch(/\x1b/);
    expect(text.split('\n').every((l) => l === l.trimEnd())).toBe(true);
  });

  it('prints the same bytes twice', async () => {
    expect(await print(groupedPlatform)).toBe(await print(groupedPlatform));
  });

  it('puts the arrowhead just outside the target card', async () => {
    const layout = await layoutCells(commerceApi, metrics);
    const raster = rasterize(layout, dark, NO_FOCUS, metrics);
    const entry = commerceApi.edges.find((e) => layout.edges[e.id]!.at(-1)!.x === layout.nodes[e.to]!.x)!;
    const card = layout.nodes[entry.to]!;
    expect(raster.ch[cellAt(raster, card.x - 1, layout.edges[entry.id]!.at(-1)!.y)]).toBe('▶');
  });

  it('dims what is outside the focus and marks the selection', async () => {
    const layout = await layoutCells(commerceApi, metrics);
    const { id, from, to } = commerceApi.edges[0]!;
    const raster = rasterize(layout, dark, { nodes: new Set([from, to]), edges: new Set([id]), selected: from }, metrics);
    const topLeft = (node: string) => raster.st[cellAt(raster, layout.nodes[node]!.x, layout.nodes[node]!.y)];
    expect(topLeft(from)).toEqual(dark.selected);
    expect(topLeft(to)?.dim).toBeFalsy();
    expect(commerceApi.nodes.some((n) => n.id !== from && n.id !== to && topLeft(n.id)?.dim === true)).toBe(true);
  });

  it('paints cards in focus with their fill, and only the view gets surfaces and grid dots', async () => {
    const layout = await layoutCells(commerceApi, metrics);
    const { id, from, to } = commerceApi.edges[0]!;
    const focus = { nodes: new Set([from, to]), edges: new Set([id]), selected: from };
    const painted = rasterize(layout, dark, focus, metrics, true);
    const inside = (node: string) => painted.st[cellAt(painted, layout.nodes[node]!.x + 1, layout.nodes[node]!.y + 1)];
    const type = (node: string) => commerceApi.nodes.find((n) => n.id === node)!.type;
    expect(inside(to)?.bg).toBe(dark.card(type(to)).fill);
    const outside = commerceApi.nodes.find((n) => !focus.nodes.has(n.id))!;
    expect(inside(outside.id)?.bg).not.toBe(dark.card(outside.type).fill);
    expect(painted.st.every((style) => style?.bg)).toBe(true);
    const plain = rasterize(layout, dark, focus, metrics);
    const dots = (r: Raster) => r.ch.filter((c) => c === '·').length;
    expect(dots(painted)).toBeGreaterThan(dots(plain));
    expect(plain.st.some((style) => style?.bg)).toBe(false);
  });

  it('keeps group and stage titles whole where a line crosses them', () => {
    const layout: CellLayout = {
      draft: {
        kind: 'architecture',
        title: 't',
        groups: [{ id: 'tier', label: 'Data tier' }],
        nodes: [
          { id: 'a', type: 'service', card: { title: 'a' } },
          { id: 'b', type: 'service', card: { title: 'b' } },
        ],
        edges: [{ id: 'ab', from: 'a', to: 'b' }],
      },
      width: 24,
      height: 13,
      nodes: { a: { x: 0, y: 0, w: 14, h: 3 }, b: { x: 0, y: 10, w: 14, h: 3 } },
      groups: { tier: { x: 1, y: 5, w: 20, h: 3 } },
      edges: { ab: [{ x: 5, y: 2 }, { x: 5, y: 10 }] },
      labels: {},
      stages: { two: { x: 4, y: 8, text: 'Two' } },
    };
    const rows = rasterText(rasterize(layout, dark, NO_FOCUS, metrics)).split('\n');
    expect(rows[5]).toBe(' ┌─ Data tier ──────┐');
    expect(rows[8]).toBe('    Two');
    expect([rows[4]![5], rows[6]![5], rows[7]![5], rows[9]![5]]).toEqual(['│', '│', '│', '▼']);
  });

  it('keeps wide text inside its card and the row width', async () => {
    const title = '注文サービス';
    const draft: DiagramDraft = {
      kind: 'architecture',
      title: 'Orders',
      nodes: [
        { id: 'orders', type: 'service', card: { title } },
        { id: 'courier', type: 'external', card: { title: 'Courier' } },
      ],
      edges: [{ id: 'ship', from: 'orders', to: 'courier', label: '🚚 ship' }],
    };
    const layout = await layoutCells(draft, metrics);
    const raster = rasterize(layout, dark, NO_FOCUS, metrics);
    const text = rasterText(raster);
    expect(text.split('\n').every((l) => metrics.width(l) <= raster.w)).toBe(true);
    expect(text).toContain('🚚 ship');
    const card = layout.nodes.orders!;
    for (const c of title) {
      const i = raster.ch.indexOf(c);
      const [x, y] = [i % raster.w, Math.floor(i / raster.w)];
      expect(y).toBe(card.y + 1);
      expect(x).toBeGreaterThan(card.x);
      expect(x + 1).toBeLessThan(card.x + card.w - 1);
      expect(raster.ch[i + 1]).toBe('');
    }
  });

  it.each([
    ['commerce-api', commerceApi],
    ['grouped-platform', groupedPlatform],
  ] as const)('draws control characters in %s as U+FFFD, in the columns they were measured in', async (_, draft) => {
    const layout = await layoutCells(hostile(draft), metrics);
    const text = rasterText(rasterize(layout, dark, NO_FOCUS, metrics));
    expect(text.replaceAll('\n', '')).not.toMatch(CONTROL);
    expect(text.split('\n').every((line) => metrics.width(line) <= layout.width)).toBe(true);
    expect(text).toContain(OSC52_SHOWN);
    expect(text).toBe(await print(hostile(draft, OSC52_SHOWN)));
  });
});
