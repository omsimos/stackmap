import { select } from 'd3-selection';
import 'd3-transition';
import { zoom, zoomIdentity, type D3ZoomEvent, type ZoomBehavior } from 'd3-zoom';
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Point, Rect } from '@stackmap/core';
import { clearStoredViewport, readStoredViewport } from '../live';
import { CHROME_INSET, clampZoom, fitTransform, MAX_ZOOM, MIN_ZOOM, openingTransform, viewportRect, ZOOM_STEP, type Size, type Transform } from './viewport';

/** `instant` skips the animation: drags and key auto-repeat would otherwise interrupt it every frame. */
interface MoveOptions {
  instant?: boolean;
}

/** Camera moves. Stable across renders, so consumers don't re-render on every pan/zoom frame. */
export interface Camera {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
  /** `keep`: what stays on stage, at the least its left edge, where centring on `p` would push it off */
  centerOn(p: Point, opts?: MoveOptions & { keep?: Rect }): void;
  /** Fit an arbitrary diagram-space rect (e.g. a view's members), never zooming past 100%. */
  fitRect(r: Rect): void;
  panBy(dx: number, dy: number, opts?: MoveOptions): void;
  /** Pan the least distance that brings `r` fully on stage, or its start where it doesn't fit; no-op when it already is. */
  ensureVisible(r: Rect): void;
}

export interface ViewportApi extends Camera {
  transform: Transform;
  stage: Size;
  camera: Camera;
  /** the camera came back from a live reload rather than a fresh fit */
  restored: boolean;
}

/**
 * `zoom`: the wheel zooms, as in a delivered file, which is the whole page. `modifier`: the viewer sits in a page
 * that scrolls, so a plain wheel and a one-finger drag are the page's; ctrl/⌘ + wheel (a trackpad pinch) zooms and
 * two fingers pan and pinch.
 */
export type WheelMode = 'zoom' | 'modifier';

// d3-zoom's default filter, plus the modifier mode's rules. Events it rejects are never prevented.
const zoomFilter = (wheel: WheelMode) => (event: WheelEvent & TouchEvent & MouseEvent) => {
  if (wheel === 'zoom') return (!event.ctrlKey || event.type === 'wheel') && !event.button;
  if (event.type === 'wheel') return event.ctrlKey || event.metaKey;
  if (event.type === 'touchstart') return event.touches.length > 1;
  return !event.ctrlKey && !event.button;
};

const duration = (opts?: MoveOptions) => (opts?.instant || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 150);
/** Kept between the edge of the stage and what the camera brings there, in px. */
const STAGE_MARGIN = 24;
const sizeOf = (el: HTMLElement): Size => ({ width: el.clientWidth, height: el.clientHeight });
const toZoom = (t: Transform) => zoomIdentity.translate(t.x, t.y).scale(t.k);

export function useZoom(stageRef: RefObject<HTMLDivElement | null>, content: Rect, wheel: WheelMode = 'zoom'): ViewportApi {
  const [transform, setTransform] = useState<Transform>({ x: 0, y: 0, k: 1 });
  // Where the camera is, or is gliding to: every move starts from here, never from a frame on the way.
  const target = useRef(transform);
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const behavior = useRef<ZoomBehavior<HTMLDivElement, unknown> | null>(null);
  // Read once per mount; `stackmap serve` stores the camera right before it reloads the page.
  const [stored] = useState(() => readStoredViewport());
  // The diagram the camera has opened on. StrictMode runs the effect twice for one, which must not undo a move in between.
  const opened = useRef<Rect | null>(null);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sel = select(el);
    const z = zoom<HTMLDivElement, unknown>()
      .scaleExtent([MIN_ZOOM, MAX_ZOOM])
      // d3 divides by this size on the way, and a stage can hide mid-glide: a zero would make the camera NaN.
      .extent((): [[number, number], [number, number]] => [[0, 0], [Math.max(1, el.clientWidth), Math.max(1, el.clientHeight)]])
      .filter(zoomFilter(wheel))
      // While the camera moves the scene rides its own compositor layer, so a big diagram isn't repainted every
      // frame; dropping it afterwards re-rasters the text sharp at the new zoom.
      .on('start', () => el.setAttribute('data-moving', ''))
      .on('end', () => el.removeAttribute('data-moving'))
      .on('zoom', (event: D3ZoomEvent<HTMLDivElement, unknown>) => {
        const { x, y, k } = event.transform;
        setTransform({ x, y, k });
      })
      // The user taking over. While a button is held, and for 150ms after a wheel tick, d3 reports a glide's frames
      // under that old event: only one still being dispatched is the user's.
      .on('start.user zoom.user', (event: D3ZoomEvent<HTMLDivElement, unknown>) => {
        if (!event.sourceEvent?.eventPhase) return;
        sel.interrupt();
        target.current = event.transform;
      });
    // d3 zooms out for a long glide, below the range too, and a press could stop it there.
    const path = z.interpolate();
    z.interpolate((from, to) => {
      const at = path(from, to);
      const widest = Math.max(1, el.clientWidth, el.clientHeight) / MIN_ZOOM;
      return (t) => {
        const [x, y, width] = at(t);
        return [x, y, Math.min(width, widest)];
      };
    });
    // Double-click zoom is a surprise in a viewer where clicks will select nodes (M3).
    sel.call(z).on('dblclick.zoom', null);
    // d3 claims every touch; in a scrolling page the browser keeps one-finger scrolling.
    if (wheel === 'modifier') el.style.touchAction = 'pan-x pan-y';
    behavior.current = z;

    const sized = () => {
      const size = sizeOf(el);
      setStage(size);
      // A stage that mounts hidden or collapsed has no size to fit to; fit on its first real one instead.
      if (opened.current === content || !(stored || (size.width > 0 && size.height > 0))) return;
      opened.current = content;
      target.current = stored ?? openingTransform(content, size, CHROME_INSET);
      sel.call(z.transform, toZoom(target.current));
    };
    sized();
    if (stored) clearStoredViewport();

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(sized);
    observer?.observe(el);
    return () => {
      observer?.disconnect();
      sel.on('.zoom', null);
      behavior.current = null;
    };
  }, [stageRef, content, stored, wheel]);

  const camera = useMemo<Camera>(() => {
    /** Every move says where it ends, given where the last one does; null leaves the camera be. */
    const move = (end: (from: Transform, size: Size) => Transform | null, opts?: MoveOptions) => {
      const el = stageRef.current;
      const z = behavior.current;
      if (!el || !z) return;
      const size = sizeOf(el);
      // A 0×0 stage has nothing to show, and nothing to work a move out from.
      const next = size.width > 0 && size.height > 0 && end(target.current, size);
      if (!next) return;
      target.current = next;
      const ms = duration(opts);
      // A 0ms transition still lands a frame later, so rapid instant moves would cancel each other.
      if (ms) select(el).transition().duration(ms).call(z.transform, toZoom(next));
      else select(el).call(z.transform, toZoom(next));
    };
    const zoomBy = (factor: number) =>
      move(({ x, y, k }, { width, height }) => {
        const zoomed = clampZoom(k * factor);
        const about = (centre: number, v: number) => centre - ((centre - v) * zoomed) / k;
        return { x: about(width / 2, x), y: about(height / 2, y), k: zoomed };
      });
    return {
      zoomIn: () => zoomBy(ZOOM_STEP),
      zoomOut: () => zoomBy(1 / ZOOM_STEP),
      fit: () => move((_, size) => fitTransform(content, size, { inset: CHROME_INSET })),
      // Centre between the chrome bands, not on the raw stage, so the node doesn't sit under the toolbar.
      centerOn: (p, opts) =>
        move(({ k }, { width, height }) => ({ x: Math.max(width / 2 - p.x * k, opts?.keep ? STAGE_MARGIN - opts.keep.x * k : -Infinity), y: (height + CHROME_INSET.top - CHROME_INSET.bottom) / 2 - p.y * k, k }), opts),
      fitRect: (r) =>
        move((_, size) => {
          const t = fitTransform(r, size, { inset: CHROME_INSET });
          // A view of two cards shouldn't blow up to 200%; cap at 100% and centre between the chrome bands.
          const band = size.height - CHROME_INSET.top - CHROME_INSET.bottom;
          return t.k <= 1 ? t : { x: (size.width - r.width) / 2 - r.x, y: CHROME_INSET.top + (band - r.height) / 2 - r.y, k: 1 };
        }),
      panBy: (dx, dy, opts) => move(({ x, y, k }) => ({ x: x + dx, y: y + dy, k }), opts),
      ensureVisible: (r) =>
        move((from, size) => {
          const { k } = from;
          const margin = STAGE_MARGIN / k;
          const full = viewportRect(from, size);
          // Treat the overlay bands as off-screen so a focused card never ends up under the chrome.
          const v = { ...full, y: full.y + CHROME_INSET.top / k, height: full.height - (CHROME_INSET.top + CHROME_INSET.bottom) / k };
          const shift = (lo: number, length: number, vlo: number, vlength: number) => {
            if (lo - margin < vlo || length + 2 * margin > vlength) return lo - margin - vlo;
            return lo + length + margin > vlo + vlength ? lo + length + margin - (vlo + vlength) : 0;
          };
          const dx = shift(r.x, r.width, v.x, v.width);
          const dy = shift(r.y, r.height, v.y, v.height);
          return dx || dy ? { x: from.x - dx * k, y: from.y - dy * k, k } : null;
        }),
    };
  }, [stageRef, content]);

  return { transform, stage, camera, restored: stored !== null, ...camera };
}
