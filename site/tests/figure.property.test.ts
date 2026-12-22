import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as fc from 'fast-check';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FitDiagram } from '../components/diagram/FitDiagram';
import { useFit } from '../components/diagram/useFit';
import { LinkedFigure } from '../components/docs/LinkedFigure';

// Hooks run at once against refs the test fills, so the components' own handlers and effects run without a browser.
const hooks = vi.hoisted(() => ({ live: false, refs: [] as { current: unknown }[], fill: [] as unknown[], set: [] as unknown[] }));
vi.mock('react', async (original) => {
  const react = await original<typeof import('react')>();
  return {
    ...react,
    useRef: (value: unknown) => {
      if (!hooks.live) return react.useRef(value);
      const ref = { current: hooks.fill[hooks.refs.length] ?? value };
      hooks.refs.push(ref);
      return ref;
    },
    useState: (value: unknown) => (hooks.live ? [typeof value === 'function' ? value() : value, (v: unknown) => hooks.set.push(v)] : react.useState(value)),
    useCallback: (fn: () => void, deps: unknown[]) => (hooks.live ? fn : react.useCallback(fn, deps)),
    useLayoutEffect: (fn: () => void, deps: unknown[]) => (hooks.live ? void fn() : react.useLayoutEffect(fn, deps)),
  };
});

const mount = <T,>(refs: unknown[], component: () => T): T => {
  Object.assign(hooks, { live: true, refs: [], fill: refs, set: [] });
  try {
    return component();
  } finally {
    hooks.live = false;
  }
};

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** As much of an element as the figure reads and marks. */
class Drawn {
  classes: Set<string>;
  constructor(
    public attrs: Record<string, string>,
    public box: Box = { left: 0, top: 0, right: 0, bottom: 0 },
    public within: Drawn[] = [],
    ...classes: string[]
  ) {
    this.classes = new Set(classes);
  }
  classList = { add: (c: string) => this.classes.add(c), remove: (c: string) => this.classes.delete(c) };
  getAttribute = (name: string) => this.attrs[name] ?? null;
  setAttribute = (name: string, value: string) => void (this.attrs[name] = value);
  removeAttribute = (name: string) => void delete this.attrs[name];
  getBoundingClientRect = () => ({ ...this.box, width: this.box.right - this.box.left, height: this.box.bottom - this.box.top });
  closest = () => this;
  querySelectorAll = (selector: string) => {
    const parts = [...selector.split(' ').at(-1)!.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)];
    return this.within.filter((e) => parts.every(([, cls, attr, value]) => (cls ? e.classes.has(cls) : attr! in e.attrs && (value === undefined || e.attrs[attr!] === value))));
  };
}

const find = (node: ReactNode, matches: (props: Record<string, unknown>) => boolean): Record<string, unknown> | undefined => {
  if (Array.isArray(node)) return node.map((n) => find(n, matches)).find(Boolean);
  if (!isValidElement(node)) return undefined;
  const { props } = node as ReactElement<Record<string, unknown> & { children?: ReactNode }>;
  return matches(props) ? props : find(props.children, matches);
};

const still = { html: '', box: { x: 0, y: 0, width: 800, height: 600 }, title: 'x', nodes: 0, edges: 0 };

beforeAll(() => {
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => void (hooks.live = false));

const contains = (b: Box, x: number, y: number) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom;

const across = fc.integer({ min: -5, max: 105 });
// Left to itself, fast-check aims mostly at the edges, where frames seldom overlap.
const aim = fc.oneof(across, fc.noBias(across));

/** Frames each inside the one before, some with a card, and a point to aim at. */
const drawing = fc
  .record({
    insets: fc.array(fc.tuple(fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 9 }), fc.integer({ min: 1, max: 9 }), fc.boolean()), { minLength: 1, maxLength: 4 }),
    shuffle: fc.boolean(),
    x: aim,
    y: aim,
  })
  .map(({ insets, shuffle, x, y }) => {
    let box: Box = { left: 0, top: 0, right: 100, bottom: 100 };
    const frames: Drawn[] = [];
    const cards: Drawn[] = [];
    insets.forEach(([l, t, r, b, card], i) => {
      box = { left: box.left + l, top: box.top + t, right: box.right - r, bottom: box.bottom - b };
      frames.push(new Drawn({ 'data-frame-id': `g${i}` }, box));
      if (card) cards.push(new Drawn({ 'data-card-id': `n${i}` }, { left: box.left + 10 * i, top: box.top, right: box.left + 10 * i + 8, bottom: box.top + 8 }));
    });
    return { frames, cards, drawn: shuffle ? [...cards, ...frames.toReversed()] : [...frames, ...cards], x, y };
  });

function figure(drawn: Drawn[], owners: string[]) {
  const lines = owners.map((o) => new Drawn({ 'data-o': o }, undefined, [], 'cl'));
  const root = new Drawn({}, undefined, [...drawn, ...lines]);
  const element = mount([root], () => LinkedFigure({ still, url: '', code: null }));
  const on = (cls: string) => find(element, (p) => p.className === cls)!.onPointerMove as (e: object) => void;
  return {
    point: (x: number, y: number) => on('lf-stage')({ clientX: x, clientY: y }),
    read: (line: number) => on('lf-code')({ target: lines[line] }),
    leave: () => (find(element, (p) => !!p.onPointerLeave)!.onPointerLeave as () => void)(),
    lit: () => drawn.filter((e) => 'data-lk' in e.attrs),
    litLines: () => lines.filter((l) => l.classes.has('hl')).map((l) => l.attrs['data-o']),
  };
}
const ownerOf = (e: Drawn) => (e.attrs['data-card-id'] ? `node:${e.attrs['data-card-id']}` : e.attrs['data-edge-id'] ? `edge:${e.attrs['data-edge-id']}` : `group:${e.attrs['data-frame-id']}`);

describe('a diagram beside its JSON', () => {
  it('lights the card under the pointer, else the innermost frame around it, and the lines of just that one', async () => {
    await fc.assert(
      fc.property(drawing, ({ frames, cards, drawn, x, y }) => {
        const f = figure(drawn, drawn.map(ownerOf));
        f.point(x, y);
        const card = cards.find((c) => contains(c.box, x, y));
        const innermost = frames.findLast((g) => contains(g.box, x, y));
        const expected = card ?? innermost;
        expect(f.lit()).toEqual(expected ? [expected] : []);
        expect(f.litLines()).toEqual(expected ? [ownerOf(expected)] : []);
      }),
    );
  });

  it('lights the one card, connection or frame a line describes, and nothing once the pointer leaves', async () => {
    const edges = [0, 1].map((i) => new Drawn({ 'data-edge-id': `e${i}` }));
    await fc.assert(
      fc.property(drawing, fc.array(fc.nat(), { minLength: 1, maxLength: 4 }), ({ drawn }, moves) => {
        const all = [...drawn, ...edges.map((e) => new Drawn({ ...e.attrs }))];
        const f = figure(all, all.map(ownerOf));
        for (const move of moves) {
          const line = move % all.length;
          f.read(line);
          expect(f.lit()).toEqual([all[line]]);
          expect(f.litLines()).toEqual([ownerOf(all[line]!)]);
        }
        f.leave();
        expect([...f.lit(), ...f.litLines()]).toEqual([]);
      }),
    );
  });
});

const size = fc.integer({ min: 1, max: 4000 });
const pad = fc.integer({ min: 0, max: 60 });

describe('a diagram fitted to its box', () => {
  it('is never enlarged or turned over, fits inside the padding, and reaches it unless already at full size', async () => {
    await fc.assert(
      fc.property(size, size, size, size, pad, (width, height, w, h, p) => {
        const html = renderToStaticMarkup(createElement(FitDiagram, { still: { ...still, box: { x: 0, y: 0, width, height } }, width: w, height: h, pad: p }));
        const k = Number(/scale\(([^)]+)\)/.exec(html)![1]);
        const room = { w: Math.max(0, w - 2 * p), h: Math.max(0, h - 2 * p) };
        expect(k).toBeGreaterThanOrEqual(0);
        expect(k).toBeLessThanOrEqual(1);
        expect(k * width).toBeLessThanOrEqual(room.w + 1e-6);
        expect(k * height).toBeLessThanOrEqual(room.h + 1e-6);
        if (k < 1) expect(Math.min(room.w - k * width, room.h - k * height)).toBeCloseTo(0, 6);
      }),
    );
  });

  it('follows the size its box is laid out at, and keeps its fit while the box has none', async () => {
    await fc.assert(
      fc.property(size, size, fc.oneof(fc.constant(0), size), size, pad, (width, height, clientWidth, clientHeight, p) => {
        const [, first] = mount([{ clientWidth, clientHeight }], () => useFit({ width, height }, { width: 560, height: 420 }, p));
        const [then] = hooks.set as number[];
        const [, laidOut] = mount([null], () => useFit({ width, height }, { width: clientWidth, height: clientHeight }, p));
        expect(then ?? first).toBe(clientWidth === 0 ? first : laidOut);
      }),
    );
  });
});
