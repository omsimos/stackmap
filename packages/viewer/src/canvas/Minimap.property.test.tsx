import { fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Point, Rect } from '@stackmap/core';
import type { Emphasis } from '../explore/emphasis';
import { int, laidOut, stageSize } from './diagram.arbitrary';
import { Minimap } from './Minimap';
import { toScene, type Scene } from './scene';
import type { ViewportApi } from './useZoom';
import { MAX_ZOOM, MIN_ZOOM, viewportRect, type Transform } from './viewport';
import { ViewportProvider } from './ViewportContext';

const EPS = 1e-6;
const calm: Emphasis = { active: false, nodes: new Map(), edges: new Map() };
const camera: fc.Arbitrary<Transform> = fc.record({ x: int(-4000, 4000), y: int(-4000, 4000), k: fc.double({ min: MIN_ZOOM, max: MAX_ZOOM, noNaN: true }) });

const holds = (outer: Rect, r: Rect) =>
  r.x >= outer.x - EPS && r.y >= outer.y - EPS && r.x + r.width <= outer.x + outer.width + EPS && r.y + r.height <= outer.y + outer.height + EPS;
const rectOf = (el: Element): Rect => {
  const n = (name: string) => Number(el.getAttribute(name));
  return { x: n('x'), y: n('y'), width: n('width'), height: n('height') };
};

const radar = (scene: Scene, api: Partial<ViewportApi>) => (
  <ViewportProvider value={api as ViewportApi}>
    <Minimap scene={scene} emphasis={calm} />
  </ViewportProvider>
);

beforeEach(() => {
  // jsdom has neither; the map is drawn 1:1 here, so a pointer's client position is its diagram position.
  vi.stubGlobal('DOMPoint', class { constructor(public x: number, public y: number) {} matrixTransform() { return this; } }); // prettier-ignore
  Object.assign(SVGElement.prototype, { getScreenCTM: () => ({ inverse: () => ({}) }), setPointerCapture: () => {} });
});

describe('the minimap', () => {
  it('holds the whole diagram and the whole visible area, wherever the camera is', () =>
    fc.assert(
      fc.property(laidOut(), camera, stageSize, (d, transform, stage) => {
        const scene = toScene(d);
        const { container, unmount } = render(radar(scene, { transform, stage }));
        const svg = container.querySelector('.sm-minimap')!;
        const [x, y, width, height] = svg.getAttribute('viewBox')!.split(' ').map(Number) as [number, number, number, number];
        const map = { x, y, width, height };
        const box = rectOf(container.querySelector('.sm-minimap-viewport')!);
        const seen = viewportRect(transform, stage);
        for (const side of ['x', 'y', 'width', 'height'] as const) expect(box[side]).toBeCloseTo(seen[side], 6);
        expect(holds(map, box)).toBe(true);
        expect(holds(map, scene.content)).toBe(true);
        const drawn = [...container.querySelectorAll('.sm-minimap-card')].map(rectOf);
        expect(drawn).toEqual(scene.cards.map((c) => c.span?.bar ?? c.rect));
        expect(Number(svg.getAttribute('height'))).toBeGreaterThanOrEqual(60);
        expect(Number(svg.getAttribute('height'))).toBeLessThanOrEqual(160);
        unmount();
      }),
      { numRuns: 60 },
    ));

  it('pressing jumps there, dragging steers at once, and nothing moves the camera after letting go', () => {
    const p = fc.record({ x: int(-500, 3000), y: int(-500, 3000) });
    const gesture = fc.oneof(
      p.map((at) => ({ type: 'pointerDown' as const, at })),
      p.map((at) => ({ type: 'pointerMove' as const, at })),
      p.map((at) => ({ type: 'pointerUp' as const, at })),
      p.map((at) => ({ type: 'pointerCancel' as const, at })),
    );
    return fc.assert(
      fc.property(laidOut(), camera, stageSize, fc.array(gesture, { minLength: 4, maxLength: 12 }), (d, transform, stage, gestures) => {
        const centerOn = vi.fn();
        const { container, unmount } = render(radar(toScene(d), { transform, stage, centerOn }));
        const svg = container.querySelector('.sm-minimap')!;
        const expected: [Point, { instant: boolean }?][] = [];
        let held = false;
        for (const { type, at } of gestures) {
          fireEvent[type](svg, { clientX: at.x, clientY: at.y, pointerId: 1 });
          if (type === 'pointerDown') expected.push([at]);
          else if (type === 'pointerMove' && held) expected.push([at, { instant: true }]);
          held = type === 'pointerDown' || (type === 'pointerMove' && held);
        }
        expect(centerOn.mock.calls).toEqual(expected);
        unmount();
      }),
      { numRuns: 60 },
    );
  });

  it('a moving camera redraws the visible area alone, not the diagram under it', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, fc.array(camera, { minLength: 1, maxLength: 5 }), (d, stage, moves) => {
        const scene = toScene(d);
        let drawn = 0;
        const { lanes } = scene;
        Object.defineProperty(scene, 'lanes', { get: () => (drawn++, lanes) });
        const { rerender, unmount } = render(radar(scene, { transform: { x: 0, y: 0, k: 1 }, stage }));
        const once = drawn;
        expect(once).toBeGreaterThan(0);
        for (const transform of moves) rerender(radar(scene, { transform, stage }));
        expect(drawn).toBe(once);
        unmount();
      }),
      { numRuns: 40 },
    ));
});
