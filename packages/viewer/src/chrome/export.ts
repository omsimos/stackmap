import { getFontEmbedCSS, toBlob, toCanvas, toSvg } from 'html-to-image';
import type { NodeType, Point, Rect as SceneRect } from '@stackmap/core';
import { FLOW, glowAt, pointAt, PULSE, pulseFrame, ringAt, type Flow } from '../motion/flow';
import { settleAll } from '../motion/motion';

/** Space around the diagram in exports, in diagram px. */
export const EXPORT_PADDING = 32;
/** Longest canvas side browsers render (Chromium, Firefox); beyond it html-to-image silently shrinks. */
export const CANVAS_MAX = 16384;

export const exportFileName = (title: string, ext: string) =>
  `${
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'diagram'
  }.${ext}`;

/** Canvas area Safari/WebKit renders; past it the canvas silently comes out blank. */
export const CANVAS_AREA_MAX = 16_777_216;

/** The requested scale, or less when the canvas would pass either browser limit. */
export const effectiveScale = (width: number, height: number, scale: number) =>
  Math.min(scale, CANVAS_MAX / Math.max(width, height), Math.sqrt(CANVAS_AREA_MAX / (width * height)));

// Only properties that change how a card, frame or edge looks. Copying every computed property
// inline made a 6-card SVG 1.4 MB (a 500-node one ~90 MB).
const STYLE_PREFIXES = [
  'display', 'position', 'top', 'left', 'right', 'bottom', 'width', 'height', 'min-', 'max-', 'box-sizing',
  'margin', 'padding', 'flex', 'grid', 'gap', 'row-gap', 'column-gap', 'align-', 'justify-', 'place-', 'order',
  'overflow', 'text-overflow', 'white-space', 'font', 'line-height', 'letter-spacing', 'text-align',
  'text-transform', 'text-decoration', 'vertical-align', 'color', 'background', 'border', 'box-shadow',
  'outline', 'opacity', 'transform', 'fill', 'stroke', 'marker', 'visibility', 'z-index', 'inset',
  '-webkit-font-smoothing', 'shape-rendering',
];
// The snapshot re-resolves the SVG layer's var(--sm-…) colours (edges and their tones, arrowheads, handle dots,
// lifelines), so those tokens must travel; the other theme tokens would only bloat every element's inline style.
const SVG_TOKENS = /^--sm-(edge|handle|text|group-border|[a-z]+-accent)$/;
// Chromium resolves SVG geometry (path `d`, circle `r`, …) as CSS; without these the clone draws no edges.
const SVG_GEOMETRY = ['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'paint-order', 'vector-effect'];
let styleProps: string[] | undefined;
const includedStyles = (el: Element) =>
  (styleProps ??= [...getComputedStyle(el)].filter(
    (p) => SVG_GEOMETRY.includes(p) || SVG_TOKENS.test(p) || STYLE_PREFIXES.some((x) => p.startsWith(x)),
  ));

// Font CSS (the inlined Geist data URLs) is the same for every export; build it once.
let fontCss: Promise<string> | undefined;

type Options = NonNullable<Parameters<typeof toCanvas>[1]>;

/** The whole diagram and its margin, at rest, as `take` draws it: `scaleFor` picks the scale for that size. */
async function snapshot<T>(
  content: SceneRect,
  scaleFor: (width: number, height: number) => number,
  take: (node: HTMLElement, options: Options) => Promise<T>,
) {
  // The clone copies computed styles: an export mid-intro would otherwise keep faded cards and half-drawn edges.
  await settleAll();
  const node = document.querySelector<HTMLElement>('.sm-viewport');
  if (!node) throw new Error('no diagram on the page');
  const width = Math.ceil(content.width + 2 * EXPORT_PADDING);
  const height = Math.ceil(content.height + 2 * EXPORT_PADDING);
  const scale = scaleFor(width, height);
  const stage = getComputedStyle(document.documentElement).getPropertyValue('--sm-stage').trim();
  fontCss ??= getFontEmbedCSS(node);
  const options: Options = {
    width,
    height,
    pixelRatio: scale,
    backgroundColor: stage,
    fontEmbedCSS: await fontCss,
    includeStyleProperties: includedStyles(node),
    // Playing pulses are the live view's, not the diagram's: a still never shows one mid-edge.
    filter: (el) => !(el instanceof Element && el.hasAttribute('data-flow')),
    style: {
      transform: `translate(${EXPORT_PADDING - content.x}px, ${EXPORT_PADDING - content.y}px)`,
      width: `${width}px`,
      height: `${height}px`,
    },
  };
  // An export is the diagram, not the camera: labels the zoom has faded are drawn, at once, for the snapshot.
  node.classList.add('sm-exporting');
  try {
    return { image: await take(node, options), scale, stage };
  } finally {
    node.classList.remove('sm-exporting');
  }
}

/** The whole diagram at 1:1 (not just what's on screen), on the stage background. */
export async function exportPng(content: SceneRect, scale: 1 | 2): Promise<{ blob: Blob; scale: number }> {
  const { image, scale: effective } = await snapshot(content, (width, height) => effectiveScale(width, height, scale), toBlob);
  if (!image) throw new Error('PNG export produced no image');
  return { blob: image, scale: effective };
}

/**
 * SVG wrapping an HTML snapshot in <foreignObject>: exact look, fonts embedded, but not editable
 * vector shapes, and some tools (Figma, Illustrator) don't render foreignObject.
 */
export async function exportSvg(content: SceneRect): Promise<Blob> {
  const { image: url } = await snapshot(content, () => 1, toSvg);
  // A Blob instead of a multi-megabyte data: URL on an <a href>.
  return new Blob([decodeURIComponent(url.slice(url.indexOf(',') + 1))], { type: 'image/svg+xml' });
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Whether this browser can encode `type` from a canvas (Safari writes PNG when asked for WebP). */
export function canEncode(type: string): boolean {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    return c.toDataURL(type).startsWith(`data:${type}`);
  } catch {
    return false;
  }
}

const canvasBlob = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(`the browser produced no ${type}`))), type, quality));

/** JPEG or WebP of the whole diagram at 2× (less past the canvas limits), on the stage background. */
export async function exportRaster(content: SceneRect, type: 'image/jpeg' | 'image/webp'): Promise<{ blob: Blob; scale: number }> {
  const { image, scale } = await snapshot(content, (width, height) => effectiveScale(width, height, 2), toCanvas);
  return { blob: await canvasBlob(image, type, 0.92), scale };
}

/** Video containers in preference order; the first this browser's MediaRecorder can write wins. */
const VIDEO_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
export function videoType(): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return null;
  return VIDEO_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) ?? null;
}
export const videoExtension = (type: string) => (type.startsWith('video/mp4') ? 'mp4' : 'webm');

export const VIDEO = { duration: 6000, fps: 30, maxWidth: 1920, maxHeight: 1080 } as const;

/** How much of the flow (its own ms) a video records: whole loops, lasting at least VIDEO.duration at `speed`. */
export const videoSpan = (period: number, speed: number) => Math.ceil((VIDEO.duration * speed) / period) * period;

/**
 * A short video of the diagram with a flow playing on it at `speed`: the snapshot every export uses, and the live
 * canvas's pulses (`colorOf` resolving a tint to a colour), for whole loops of at least VIDEO.duration. Recorded
 * from a canvas with MediaRecorder.
 */
export async function exportVideo(content: SceneRect, flow: Flow, colorOf: (tint: NodeType) => string, type: string, speed: number): Promise<Blob> {
  // A frame the encoder can keep up with: the whole diagram inside 1920×1080.
  const encodable = (width: number, height: number) => Math.min(effectiveScale(width, height, 2), VIDEO.maxWidth / width, VIDEO.maxHeight / height);
  const { image: base, scale, stage } = await snapshot(content, encodable, toCanvas);
  const out = document.createElement('canvas');
  // Encoders want even dimensions.
  out.width = base.width - (base.width % 2);
  out.height = base.height - (base.height % 2);
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('no 2D canvas');
  const at = (p: Point) => ({ x: (p.x - content.x + EXPORT_PADDING) * scale, y: (p.y - content.y + EXPORT_PADDING) * scale });
  const pulses = flow.pulses.map((p) => ({ pulse: p, color: colorOf(p.tint), glowColor: p.glow ? colorOf(p.glow.tint) : '', path: p.path.map(at) }));
  const span = videoSpan(flow.period, speed);
  const circle = (c: Point, r: number) => {
    ctx.beginPath();
    ctx.arc(c.x, c.y, r * scale, 0, Math.PI * 2);
  };
  // The live layer's look (FlowLayer), drawn over the snapshot: glows are clipped to outside their target,
  // since here there are no cards above them to hide the inner part.
  const frame = (ms: number) => {
    ctx.globalAlpha = 1;
    ctx.drawImage(base, 0, 0);
    for (const { pulse: p, color, glowColor, path } of pulses) {
      const f = pulseFrame(flow, p, ms);
      if (!f) continue;
      ctx.fillStyle = ctx.strokeStyle = color;
      if (f.land !== null && p.glow) {
        const g = glowAt(p.glow, f.land);
        const o = at(p.glow.rect);
        const r = at(g.rect);
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, out.width, out.height);
        ctx.roundRect(o.x, o.y, p.glow.rect.width * scale, p.glow.rect.height * scale, p.glow.radius * scale);
        ctx.clip('evenodd');
        ctx.beginPath();
        ctx.roundRect(r.x, r.y, g.rect.width * scale, g.rect.height * scale, g.radius * scale);
        ctx.globalAlpha = g.opacity;
        ctx.fillStyle = glowColor;
        ctx.fill();
        ctx.restore();
      } else if (f.land !== null) {
        const ring = ringAt(f.land, 3, 12);
        circle(path.at(-1)!, ring.r);
        ctx.lineWidth = 1.5 * scale;
        ctx.globalAlpha = ring.opacity;
        ctx.stroke();
      }
      if (f.trail) {
        const [from, to] = f.trail;
        for (const [fraction, width, opacity] of PULSE.trail) {
          const start = Math.max(from, to - (to - from) * fraction);
          ctx.beginPath();
          ctx.moveTo(path[0]!.x, path[0]!.y);
          path.slice(1).forEach((q) => ctx.lineTo(q.x, q.y));
          ctx.setLineDash([(to - start) * scale, (p.length + FLOW.tail) * scale]);
          ctx.lineDashOffset = -start * scale;
          ctx.lineWidth = width * scale;
          ctx.lineJoin = 'round';
          ctx.globalAlpha = p.kind === 'sync' ? opacity : opacity * 0.4;
          ctx.stroke();
        }
        ctx.setLineDash([]);
      }
      if (f.depart !== null) {
        const ring = ringAt(f.depart, 2, 9);
        circle(path[0]!, ring.r);
        ctx.lineWidth = 1.5 * scale;
        ctx.globalAlpha = ring.opacity;
        ctx.stroke();
      }
      if (f.head === null) continue;
      const head = (d: number) => at(pointAt(p.path, d));
      ctx.globalAlpha = 1;
      if (p.kind === 'async') {
        [0, 1, 2].forEach((j) => {
          const d = f.head! - j * PULSE.packetGap;
          if (d < 0) return;
          circle(head(d), PULSE.packet);
          ctx.globalAlpha = 1 - j * 0.3;
          ctx.fill();
        });
      } else if (p.kind === 'return') {
        circle(head(f.head), PULSE.core + 0.5);
        ctx.fillStyle = stage;
        ctx.fill();
        ctx.lineWidth = 1.75 * scale;
        ctx.stroke();
      } else {
        circle(head(f.head), PULSE.halo);
        ctx.globalAlpha = PULSE.haloOpacity;
        ctx.fill();
        circle(head(f.head), PULSE.core);
        ctx.globalAlpha = 1;
        ctx.fill();
      }
    }
  };
  frame(0);
  const stream = out.captureStream(VIDEO.fps);
  const chunks: Blob[] = [];
  let failure: Error | null = null;
  // A hidden tab stops drawing frames; say so rather than save a frozen video.
  const onHidden = () => document.hidden && (failure ??= new Error('the tab was hidden while recording'));
  try {
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onerror = () => (failure = new Error('the browser stopped recording'));
    const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
    recorder.start();
    document.addEventListener('visibilitychange', onHidden);
    const began = performance.now();
    try {
      await new Promise<void>((resolve) => {
        const tick = () => {
          const ms = (performance.now() - began) * speed;
          frame(ms);
          if (ms < span && !failure) requestAnimationFrame(tick);
          else resolve();
        };
        requestAnimationFrame(tick);
      });
    } finally {
      document.removeEventListener('visibilitychange', onHidden);
      if (recorder.state !== 'inactive') recorder.stop();
      await stopped;
    }
  } finally {
    stream.getTracks().forEach((t) => t.stop());
  }
  if (failure) throw failure;
  if (!chunks.length) throw new Error('the recording came out empty');
  return new Blob(chunks, { type: type.split(';')[0] });
}
