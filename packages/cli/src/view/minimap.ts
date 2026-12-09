import { createCanvas, drawCanvas, type Frame, type Rect } from 'tui';
import type { CellLayout } from '@stackmap/layout';
import { mix, type Palette } from './palette';
import type { Point } from './motion';
import type { Focus } from './raster';

/** A canvas cell holds one pixel across and two down, so a map cell is one pixel by two at scale 1. */
const PIXELS_DOWN = 2;

export interface MinimapFit {
  rect: Rect;
  /** map cells a pixel spans */
  scale: number;
  /** the pixel the map's top-left cell lands on */
  offset: Point;
}

export function fitMinimap(rect: Rect, layout: Pick<CellLayout, 'width' | 'height'>): MinimapFit {
  const [across, down] = [rect.columns, rect.rows * PIXELS_DOWN];
  const scale = Math.max(layout.width / across, (layout.height * PIXELS_DOWN) / down, 1e-9);
  const offset = {
    x: Math.floor((across - layout.width / scale) / 2),
    y: Math.floor((down - (layout.height * PIXELS_DOWN) / scale) / 2),
  };
  return { rect, scale, offset };
}

/** The map cell under a screen cell of the minimap. */
export function minimapCell({ rect, scale, offset }: MinimapFit, x: number, y: number): Point {
  return {
    x: Math.round((x - rect.x - offset.x) * scale),
    y: Math.round((((y - rect.y) * PIXELS_DOWN - offset.y) * scale) / PIXELS_DOWN),
  };
}

const rgb = (hex: string | undefined) => (hex?.startsWith('#') ? Number.parseInt(hex.slice(1), 16) : 0x808080);

export type Minimap = ReturnType<typeof createMinimap>;

export function createMinimap(palette: Palette) {
  const canvas = createCanvas('blocks');
  const edge = rgb(palette.edge.fg);
  const faint = rgb(palette.faint.fg);
  const window = rgb(mix(palette.muted.fg!, palette.surface.raised, 0.45));
  const chosen = rgb(palette.selected.fg);

  /** `packets` are map cells, each lit in its own color over the nodes and edges. */
  function draw(frame: Frame, fit: MinimapFit, layout: CellLayout, focus: Focus, view: Rect, packets: (Point & { color: string })[] = []) {
    const { scale, offset } = fit;
    const px = (x: number) => offset.x + x / scale;
    const py = (y: number) => offset.y + (y * PIXELS_DOWN) / scale;
    canvas.resize(fit.rect.columns, fit.rect.rows);
    // An empty pixel shows the terminal's own background, not the panel's.
    canvas.clear(rgb(palette.surface.raised));
    // Focused edges last, so they draw over the faint ones they cross.
    const edges = Object.entries(layout.edges).sort(([a], [b]) => Number(!!focus.edges?.has(a)) - Number(!!focus.edges?.has(b)));
    for (const [id, points] of edges) {
      const color = focus.edges?.has(id) ? edge : faint;
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1]!, points[i]!];
        canvas.line(px(a.x), py(a.y), px(b.x), py(b.y), color);
      }
    }
    for (const n of layout.draft.nodes) {
      const card = layout.nodes[n.id];
      if (!card) continue;
      const lit = focus.nodes === null || focus.nodes.has(n.id);
      const color = focus.selected === n.id ? chosen : rgb(lit ? palette.accent(n.type) : palette.quiet(n.type));
      canvas.rect(px(card.x), py(card.y), Math.max(1, card.w / scale), Math.max(1, (card.h * PIXELS_DOWN) / scale), color);
    }
    for (const p of packets) canvas.set(Math.floor(px(p.x)), Math.floor(py(p.y)), rgb(p.color));
    const [left, top] = [px(view.x), py(view.y)];
    const [right, bottom] = [px(view.x + view.columns) - 1, py(view.y + view.rows) - 1];
    canvas.line(left, top, right, top, window);
    canvas.line(left, bottom, right, bottom, window);
    canvas.line(left, top, left, bottom, window);
    canvas.line(right, top, right, bottom, window);
    drawCanvas(frame, fit.rect, canvas);
  }

  return { draw };
}
