import { render } from '@testing-library/react';
import * as fc from 'fast-check';
import { toBlob, toCanvas, toSvg } from 'html-to-image';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { themeVars, tokens, type Rect } from '@stackmap/core';
import { contentRect, int, laidOut, visibleText } from '../canvas/diagram.arbitrary';
import { toScene } from '../canvas/scene';
import { StaticScene } from '../canvas/StaticScene';
import { emphasis } from '../explore/emphasis';
import { buildGraph } from '../explore/graph';
import { INITIAL, SPEEDS } from '../explore/state';
import { flowOf } from '../motion/flowOf';
import { popIn } from '../motion/motion';
import { CANVAS_AREA_MAX, CANVAS_MAX, download, effectiveScale, EXPORT_PADDING, exportFileName, exportPng, exportRaster, exportSvg, exportVideo, VIDEO, videoSpan } from './export';

vi.mock('html-to-image', () => ({ getFontEmbedCSS: vi.fn(async () => '@font-face{}'), toBlob: vi.fn(), toCanvas: vi.fn(), toSvg: vi.fn() }));

type Options = NonNullable<Parameters<typeof toBlob>[1]>;
const TOKENS = themeVars(tokens.light).match(/--sm-[a-z-]+/g)!;
const GEOMETRY = ['d', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y'];
const PAINT = ['stroke', 'stroke-width', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'marker-end', 'fill', 'fill-opacity', 'opacity', 'visibility'];
const NOISE = ['animation-name', 'transition-property', 'scroll-margin-top', 'cursor', '--tw-ring-color', 'perspective', 'zoom'];

let taken: Options[];
let atSnapshot: { exporting: boolean; animating: number }[];
let animating: number;
const shoot = <T,>(result: T) =>
  vi.fn(async (node: HTMLElement, options?: Options) => {
    taken.push(options!);
    atSnapshot.push({ exporting: node.classList.contains('sm-exporting'), animating });
    return result;
  });

beforeEach(() => {
  taken = [];
  atSnapshot = [];
  animating = 0;
  document.body.innerHTML = '<div class="sm-viewport"></div>';
  const style = Object.assign([...TOKENS, ...GEOMETRY, ...PAINT, ...NOISE], { getPropertyValue: (name: string) => (name === '--sm-stage' ? ' #fff ' : '') });
  vi.stubGlobal('getComputedStyle', () => style);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.animate = () => (animating++, { finished: new Promise(() => {}), cancel: () => animating-- }) as unknown as Animation;
  vi.mocked(toBlob).mockImplementation(shoot(new Blob(['png'])));
  vi.mocked(toSvg).mockImplementation(shoot(`data:image/svg+xml;charset=utf-8,${encodeURIComponent('<svg>é 漢</svg>')}`));
  vi.mocked(toCanvas).mockImplementation(async (node, options) => {
    await shoot(null)(node as HTMLElement, options as Options);
    const canvas = document.createElement('canvas');
    canvas.width = options!.width! * options!.pixelRatio!;
    canvas.height = options!.height! * options!.pixelRatio!;
    return canvas;
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done, type) => done(new Blob(['x'], { type })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

const viewport = () => document.querySelector<HTMLElement>('.sm-viewport')!;
const huge: fc.Arbitrary<Rect> = fc.record({ x: int(-500, 500), y: int(-500, 500), width: int(1, 60_000), height: int(1, 60_000) });
const stills = fc.constantFrom(
  (c: Rect) => exportPng(c, 1),
  (c: Rect) => exportPng(c, 2),
  (c: Rect) => exportRaster(c, 'image/jpeg'),
  (c: Rect) => exportRaster(c, 'image/webp'),
);

describe('the size of an image', () => {
  it('never passes either canvas limit, never exceeds what was asked, and only shrinks as far as it must', () =>
    fc.assert(
      fc.property(int(1, 200_000), int(1, 200_000), fc.constantFrom(1, 2), (width, height, asked) => {
        const s = effectiveScale(width, height, asked);
        const [side, area] = [Math.max(width, height) * s, width * s * height * s];
        expect(s).toBeGreaterThan(0);
        expect(s).toBeLessThanOrEqual(asked);
        expect(side).toBeLessThanOrEqual(CANVAS_MAX * (1 + 1e-12));
        expect(area).toBeLessThanOrEqual(CANVAS_AREA_MAX * (1 + 1e-12));
        if (s < asked) expect(Math.max(side / CANVAS_MAX, area / CANVAS_AREA_MAX)).toBeCloseTo(1, 9);
      }),
    ));

  it('is the one the export reports, and the image frames the whole diagram with its margin', () =>
    fc.assert(
      fc.property(fc.oneof(contentRect, huge), stills, async (content, take) => {
        const { scale } = await take(content);
        const o = taken.at(-1)!;
        expect(o.pixelRatio).toBe(scale);
        expect(o.width! * scale).toBeLessThanOrEqual(CANVAS_MAX * (1 + 1e-12));
        const [dx, dy] = o.style!.transform!.match(/-?[\d.]+/g)!.map(Number) as [number, number];
        expect([content.x + dx, content.y + dy]).toEqual([EXPORT_PADDING, EXPORT_PADDING]);
        expect(o.width! - (content.x + content.width + dx)).toBeGreaterThanOrEqual(EXPORT_PADDING);
        expect(o.height! - (content.y + content.height + dy)).toBeGreaterThanOrEqual(EXPORT_PADDING);
      }),
    ));
});

describe('the snapshot', () => {
  it('is taken at rest and marked as an export, and the page is itself again afterwards, even when it fails', () =>
    fc.assert(
      fc.property(contentRect, fc.constantFrom('png', 'svg'), int(0, 4), fc.boolean(), async (content, kind, playing, fails) => {
        atSnapshot = [];
        for (let i = 0; i < playing; i++) popIn(document.createElement('div'), '0 0');
        expect(animating).toBe(playing);
        if (fails) (kind === 'png' ? vi.mocked(toBlob) : vi.mocked(toSvg)).mockImplementationOnce(async (node) => {
          await shoot(null)(node as HTMLElement);
          throw new Error('tainted');
        }); // prettier-ignore
        const job = kind === 'png' ? exportPng(content, 1) : exportSvg(content);
        await (fails ? expect(job).rejects.toThrow('tainted') : job);
        expect(atSnapshot).toEqual([{ exporting: true, animating: 0 }]);
        expect(viewport()).not.toHaveClass('sm-exporting');
      }),
      { numRuns: 60 },
    ));

  it('keeps every colour and shape the drawn lines use, and leaves out what would only bloat it', () =>
    fc.assert(
      fc.property(laidOut(), async (d) => {
        await exportPng(toScene(d).content, 1);
        const kept = new Set(taken.at(-1)!.includeStyleProperties);
        const { container, unmount } = render(<StaticScene diagram={d} />);
        const inks = [...container.querySelectorAll('svg.sm-edges [style], svg.sm-edges [fill]')].flatMap((el) => el.outerHTML.match(/var\((--[\w-]+)/g) ?? []);
        for (const ink of inks) expect(kept).toContain(ink.slice(4));
        for (const dot of container.querySelectorAll<HTMLElement>('.sm-handle')) expect(kept).toContain(dot.style.getPropertyValue('--sm-handle').slice(4, -1));
        for (const p of [...GEOMETRY, ...PAINT]) expect(kept).toContain(p);
        for (const p of [...NOISE, '--sm-page', '--sm-client-fill', '--sm-primary']) expect(kept).not.toContain(p);
        unmount();
      }),
      { numRuns: 60 },
    ));

  it('reads the fonts once, and again only after a read that failed', () =>
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }), async (loads) => {
        vi.resetModules();
        const page = await import('html-to-image');
        const fresh = await import('./export');
        vi.mocked(page.toBlob).mockImplementation(shoot(new Blob(['png'])));
        let reads = 0;
        vi.mocked(page.getFontEmbedCSS).mockImplementation(async () => {
          if (!loads[reads++]) throw new Error('no fonts');
          return '@font-face{}';
        });
        const said: string[] = [];
        for (const _ of loads) said.push(await fresh.exportPng({ x: 0, y: 0, width: 10, height: 10 }, 1).then(() => 'saved', (e: Error) => e.message));
        const loaded = loads.includes(true) ? loads.indexOf(true) : loads.length;
        expect(said).toEqual(loads.map((_, i) => (i < loaded ? 'no fonts' : 'saved')));
        expect(reads).toBe(Math.min(loaded + 1, loads.length));
      }),
      { numRuns: 30 },
    ));

  it('never catches a playing pulse', async () => {
    await exportPng({ x: 0, y: 0, width: 10, height: 10 }, 1);
    const { filter } = taken.at(-1)!;
    const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    expect(filter!(layer as unknown as HTMLElement)).toBe(true);
    layer.setAttribute('data-flow', '');
    expect(filter!(layer as unknown as HTMLElement)).toBe(false);
  });

  it('an SVG export is the document itself, in any script', async () => {
    const blob = await exportSvg({ x: 0, y: 0, width: 10, height: 10 });
    expect(blob.type).toBe('image/svg+xml');
    expect(await blob.text()).toBe('<svg>é 漢</svg>');
  });
});

describe('the file', () => {
  it('has a name any system accepts, whatever the diagram is called', () =>
    fc.assert(
      fc.property(visibleText(80), fc.constantFrom('png', '2x.png', 'svg', 'webm'), (title, ext) => {
        const name = exportFileName(title, ext);
        expect(name.endsWith(`.${ext}`)).toBe(true);
        expect(name.slice(0, -ext.length - 1)).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      }),
    ));

  it('is handed over under its name, then its memory and link are let go', () =>
    fc.assert(
      fc.property(fc.array(visibleText(), { minLength: 1, maxLength: 5 }), (titles) => {
        vi.useFakeTimers();
        const live = new Set<string>();
        let n = 0;
        vi.stubGlobal('URL', { createObjectURL: () => (live.add(`blob:${++n}`), `blob:${n}`), revokeObjectURL: (u: string) => live.delete(u) });
        const clicked: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
          expect(live).toContain(this.href);
          clicked.push(this.download);
        });
        titles.forEach((t) => download(new Blob(['x']), t));
        expect(clicked).toEqual(titles);
        expect(document.querySelectorAll('a')).toHaveLength(0);
        vi.runAllTimers();
        expect(live.size).toBe(0);
        vi.useRealTimers();
      }),
      { numRuns: 30 },
    ));
});

describe('a video', () => {
  const REASON = {
    error: /stopped recording/,
    hidden: /tab was hidden/,
    empty: /came out empty/,
    unmade: /no such recorder/,
    unstarted: /cannot start/,
    undrawn: /cannot draw/,
  };
  type Ending = 'saved' | keyof typeof REASON;
  interface Recording {
    canvas: HTMLCanvasElement;
    state: string;
    tracks: number;
    listeners: number;
  }
  const FRAME = 200;

  function record(content: Rect, flow: Parameters<typeof exportVideo>[1], speed: number, ending: Ending, at: number) {
    const seen: Recording = { canvas: null!, state: '', tracks: 1, listeners: 0 };
    let clock = 0;
    let frames = 0;
    let recorder: undefined | { state: string; onerror?: () => void; onstop?: () => void; ondataavailable?: (e: { data: Blob }) => void };
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => {
      queueMicrotask(() => {
        clock += FRAME;
        if (++frames === at && ending === 'error') recorder!.onerror?.();
        if (frames === at && ending === 'hidden') {
          hidden.mockReturnValue(true);
          document.dispatchEvent(new Event('visibilitychange'));
          hidden.mockReturnValue(false);
        }
        f(clock);
      });
    });
    const listen = vi.spyOn(document, 'addEventListener');
    const unlisten = vi.spyOn(document, 'removeEventListener');
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => {
      const draw = () => {
        if (frames >= at && ending === 'undrawn') throw new Error('cannot draw');
      };
      return new Proxy({}, { get: () => draw, set: () => true });
    }) as never);
    Object.assign(HTMLCanvasElement.prototype, {
      captureStream(this: HTMLCanvasElement) {
        seen.canvas = this;
        return { getTracks: () => [{ stop: () => seen.tracks-- }] };
      },
    });
    vi.stubGlobal(
      'MediaRecorder',
      class {
        state = 'inactive';
        onstop?: () => void;
        ondataavailable?: (e: { data: Blob }) => void;
        constructor() {
          if (ending === 'unmade') throw new Error('no such recorder');
          recorder = this;
        }
        start() {
          if (ending === 'unstarted') throw new Error('cannot start');
          this.state = 'recording';
        }
        stop() {
          this.state = 'inactive';
          this.ondataavailable?.({ data: new Blob(ending === 'empty' ? [] : ['frames']) });
          queueMicrotask(() => this.onstop?.());
        }
      },
    );
    const done = exportVideo(content, flow, () => '#000', 'video/webm;codecs=vp9', speed);
    const settled = () => {
      const count = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([type]) => type === 'visibilitychange').length;
      Object.assign(seen, { state: recorder?.state ?? 'inactive', listeners: count(listen) - count(unlisten) });
      listen.mockRestore();
      unlisten.mockRestore();
      return { ...seen, elapsed: clock };
    };
    return { done, settled };
  }

  const playable = laidOut()
    .map((d) => {
      const graph = buildGraph(d.draft.nodes.map((n) => n.id), d.draft.edges, { timed: d.draft.kind === 'sequence' });
      return flowOf(toScene(d), graph, INITIAL, emphasis(d.draft, graph, INITIAL));
    })
    .filter((f) => f.pulses.length > 0);

  it('fits a frame an encoder can keep up with, and ends in a file or in a reason, always letting go of the recorder', () =>
    fc.assert(
      fc.property(contentRect, playable, fc.constantFrom(...SPEEDS), fc.constantFrom<Ending>('saved', ...(Object.keys(REASON) as (keyof typeof REASON)[])), int(1, 20), async (content, flow, speed, ending, at) => {
        const { done, settled } = record(content, flow, speed, ending, at);
        // Everything a recording waits for is faked with microtasks: one still going when a timer fires never ends.
        const result = await Promise.race([done.catch((e: Error) => e), new Promise((over) => setTimeout(over, 0, new Error('never ended')))]);
        const end = settled();
        if (ending === 'saved') {
          expect(result).toBeInstanceOf(Blob);
          expect(end.elapsed * speed).toBeGreaterThanOrEqual(videoSpan(flow.period, speed));
        } else expect((result as Error).message).toMatch(REASON[ending]);
        const { width, height } = end.canvas;
        expect(width <= VIDEO.maxWidth && height <= VIDEO.maxHeight && width % 2 === 0 && height % 2 === 0).toBe(true);
        expect(end).toMatchObject({ state: 'inactive', tracks: 0, listeners: 0 });
      }),
      { numRuns: 100 },
    ));

  it('records whole loops, long enough to watch at any speed', () =>
    fc.assert(
      fc.property(fc.double({ min: 500, max: 25_000, noNaN: true }), fc.constantFrom(...SPEEDS), (period, speed) => {
        const span = videoSpan(period, speed);
        expect(span / period).toBeCloseTo(Math.round(span / period), 9);
        expect(span / speed).toBeGreaterThanOrEqual(VIDEO.duration - 1e-6);
        expect(span - period).toBeLessThan(VIDEO.duration * speed);
      }),
    ));
});
