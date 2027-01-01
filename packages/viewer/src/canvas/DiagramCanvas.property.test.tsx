import { act, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { StrictMode, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaidOutDiagram, Rect } from '@stackmap/core';
import { ExploreProvider } from '../explore/ExploreContext';
import { formatHash, INITIAL } from '../explore/state';
import { DiagramCanvas } from './DiagramCanvas';
import { int, laidOut, maybe, stageSize } from './diagram.arbitrary';
import { toScene } from './scene';
import { CHROME_INSET, fitTransform, openingTransform, type Size, type Transform } from './viewport';

const { layersDrawn, cardDrawn } = vi.hoisted(() => {
  // d3-timer binds the clock and requestAnimationFrame as it loads.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
  return { layersDrawn: vi.fn(), cardDrawn: vi.fn() };
});
// SceneLayers and the cards are memoised, so what they render stands in for whether they did.
vi.mock('./ArrowMarker', async (original) => ({ ...(await original<typeof import('./ArrowMarker')>()), ArrowMarkerDefs: () => (layersDrawn(), null) }));
vi.mock('../card/NodeCard', () => ({ NodeCard: ({ node }: { node: { id: string } }) => (cardDrawn(node.id), null) }));
vi.mock('../card/StepCard', () => ({ StepCard: ({ node }: { node: { id: string } }) => (cardDrawn(node.id), null) }));

const SETTLE = 400;
const wait = (ms = SETTLE) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  Element.prototype.animate = () => ({ cancel() {}, finished: new Promise(() => {}) }) as unknown as Animation;
  location.hash = '';
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

function mount(d: LaidOutDiagram, size: Size, { hash = false, strict = false, minimap = true, chrome = true, children = null as ReactNode } = {}) {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(size.width);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(size.height);
  const canvas = (
    <ExploreProvider draft={d.draft} syncHash={hash}>
      <DiagramCanvas diagram={d} minimap={minimap} chrome={chrome}>
        {children}
      </DiagramCanvas>
    </ExploreProvider>
  );
  const { container, unmount } = render(strict ? <StrictMode>{canvas}</StrictMode> : canvas);
  wait();
  return {
    container,
    unmount,
    stage: container.querySelector<HTMLElement>('.sm-stage')!,
    cards: () => [...container.querySelectorAll<HTMLElement>('.sm-card')],
    camera(): Transform {
      const [x, y, k] = container.querySelector<HTMLElement>('.sm-viewport')!.style.transform.match(/-?[\d.]+(e-?\d+)?/g)!.map(Number);
      return { x: x!, y: y!, k: k! };
    },
  };
}

const near = (a: Transform, b: Transform) => {
  expect(a.k).toBeCloseTo(b.k, 5);
  expect(a.x).toBeCloseTo(b.x, 3);
  expect(a.y).toBeCloseTo(b.y, 3);
};
const union = (rects: Rect[]): Rect => {
  const [x, y] = [Math.min(...rects.map((r) => r.x)), Math.min(...rects.map((r) => r.y))];
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
};

const ARROWS = { ArrowUp: [0, 80], ArrowDown: [0, -80], ArrowLeft: [80, 0], ArrowRight: [-80, 0] } as const;
const arrow = fc.constantFrom(...(Object.keys(ARROWS) as (keyof typeof ARROWS)[]));
const canvasKey = fc.constantFrom('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', '+', '=', '-', '0', 'Escape', 'Enter', ' ', 'm', 'p');
const small = { numRuns: 40 };

describe('keys', () => {
  it('with ⌘, Ctrl or Alt held, no key is taken from the browser: the camera, the selection and the panels stay', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, canvasKey, fc.constantFrom('metaKey', 'ctrlKey', 'altKey'), maybe(fc.nat(6)), fc.boolean(), (d, size, key, modifier, selected, onCard) => {
        const m = mount(d, size);
        const cards = m.cards();
        if (selected !== undefined) fireEvent.click(cards[selected % cards.length]!);
        wait();
        const before = [m.camera(), m.container.querySelectorAll('[aria-pressed="true"]').length, !!m.container.querySelector('.sm-minimap'), !!m.container.querySelector('[data-flow]')];
        const untouched = fireEvent.keyDown(onCard ? cards[0]! : m.stage, { key, [modifier]: true });
        wait();
        expect(untouched).toBe(true);
        expect([m.camera(), m.container.querySelectorAll('[aria-pressed="true"]').length, !!m.container.querySelector('.sm-minimap'), !!m.container.querySelector('[data-flow]')]).toEqual(before);
        m.unmount();
      }),
      small,
    ));

  it('a held arrow pans a full step for every repeat', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, arrow, int(0, 12), int(5, 60), (d, size, key, repeats, every) => {
        const m = mount(d, size);
        const from = m.camera();
        fireEvent.keyDown(m.stage, { key });
        for (let i = 0; i < repeats; i++) {
          wait(every);
          fireEvent.keyDown(m.stage, { key, repeat: true });
        }
        wait();
        const [dx, dy] = ARROWS[key];
        near(m.camera(), { x: from.x + dx * (repeats + 1), y: from.y + dy * (repeats + 1), k: from.k });
        m.unmount();
      }),
      small,
    ));

  it('P plays only when a shown connection can, and stops what plays; M shows the map only where there is one', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, maybe(fc.nat(6)), fc.boolean(), fc.boolean(), (d, size, selected, minimap, chrome) => {
        const m = mount(d, size, { minimap, chrome });
        const cards = m.cards();
        const id = selected === undefined ? null : cards[selected % cards.length]!.dataset.cardId!;
        if (id) fireEvent.click(cards[selected! % cards.length]!);
        const playable = d.draft.edges.some((e) => !id || e.from === id || e.to === id);
        for (const on of [true, false]) {
          expect(fireEvent.keyDown(document.body, { key: 'p' })).toBe(!playable);
          expect(!!m.container.querySelector('[data-flow]')).toBe(playable && on);
          expect(fireEvent.keyDown(document.body, { key: 'm' })).toBe(!(minimap && chrome));
          expect(!!m.container.querySelector('.sm-minimap')).toBe(minimap && chrome && on);
        }
        m.unmount();
      }),
      small,
    ));
});

describe('focus', () => {
  it('the canvas is one tab stop among its cards, the selected one if any, and the toolbar comes before it', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, fc.array(fc.tuple(fc.constantFrom('click', 'focus', 'Escape', 'ArrowRight', 'ArrowDown'), fc.nat(6)), { maxLength: 6 }), (d, size, steps) => {
        const m = mount(d, size, { children: <button data-testid="tool" type="button" /> });
        for (const [step, i] of steps) {
          const card = m.cards()[i % d.draft.nodes.length]!;
          if (step === 'click') fireEvent.click(card);
          else if (step === 'focus') act(() => card.focus());
          else fireEvent.keyDown(card, { key: step });
          wait(50);
          const stops = m.cards().filter((c) => c.tabIndex === 0);
          expect(stops).toHaveLength(1);
          const selected = m.cards().find((c) => c.getAttribute('aria-pressed') === 'true');
          if (selected) expect(stops[0]).toBe(selected);
        }
        const tool = m.container.querySelector('[data-testid="tool"]')!;
        expect(tool.compareDocumentPosition(m.stage) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        m.unmount();
      }),
      small,
    ));
});

describe('the camera', () => {
  it('a deep link opens on its view, and centres its card only when the view does not already show it', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, maybe(fc.nat(1)), maybe(fc.nat(6)), fc.boolean(), (d, size, viewIndex, nodeIndex, strict) => {
        const views = d.draft.views ?? [];
        const view = viewIndex === undefined ? undefined : views[viewIndex];
        const node = nodeIndex === undefined ? undefined : d.draft.nodes[nodeIndex % d.draft.nodes.length];
        location.hash = formatHash({ ...INITIAL, view: view?.id ?? null, selected: node?.id ?? null });
        const m = mount(d, size, { hash: true, strict });
        const framed = (r: Rect): Transform => {
          const t = fitTransform(r, size, { inset: CHROME_INSET });
          const band = size.height - CHROME_INSET.top - CHROME_INSET.bottom;
          return t.k <= 1 ? t : { x: (size.width - r.width) / 2 - r.x, y: CHROME_INSET.top + (band - r.height) / 2 - r.y, k: 1 };
        };
        const camera = m.camera();
        const shown = node && !view?.nodes.includes(node.id) ? d.nodes[node.id]! : null;
        const opens = view ? framed(union(view.nodes.map((n) => d.nodes[n]!))) : openingTransform(toScene(d).content, size, CHROME_INSET);
        expect(camera.k).toBeCloseTo(opens.k, 5);
        if (shown) {
          const name = toScene(d).cards.find((c) => c.node === node)!.name;
          const centred = size.width / 2 - (shown.x + shown.width / 2) * camera.k;
          expect(camera.x).toBeCloseTo(name ? Math.max(centred, 24 - name.x * camera.k) : centred, 2);
          expect((shown.y + shown.height / 2) * camera.k + camera.y).toBeCloseTo((size.height + CHROME_INSET.top - CHROME_INSET.bottom) / 2, 2);
        } else near(camera, opens);
        m.unmount();
      }),
      { numRuns: 60 },
    ));

  it('panning and zooming redraw neither the scene nor a card; selecting redraws no card’s inside', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, fc.array(fc.constantFrom('ArrowUp', 'ArrowRight', '+', '-', '0', 'wheel'), { minLength: 1, maxLength: 6 }), fc.nat(6), (d, size, moves, i) => {
        const m = mount(d, size);
        layersDrawn.mockClear();
        cardDrawn.mockClear();
        const from = m.camera();
        for (const move of moves) {
          if (move === 'wheel') fireEvent.wheel(m.stage, { deltaY: -120, clientX: 10, clientY: 10 });
          else fireEvent.keyDown(m.stage, { key: move });
          wait(60);
        }
        fireEvent.keyDown(m.stage, { key: 'ArrowUp' });
        wait();
        expect(m.camera()).not.toEqual(from);
        expect(layersDrawn).not.toHaveBeenCalled();
        fireEvent.click(m.cards()[i % d.draft.nodes.length]!);
        expect(layersDrawn).toHaveBeenCalled();
        expect(cardDrawn).not.toHaveBeenCalled();
        m.unmount();
      }),
      small,
    ));

  it('the dot grid moves and scales with the diagram, and two canvases never share a pattern', () =>
    fc.assert(
      fc.property(laidOut(), stageSize, fc.array(fc.constantFrom('ArrowUp', 'ArrowRight', '+', '-'), { maxLength: 4 }), (d, size, keys) => {
        const other = mount(d, size);
        const m = mount(d, size);
        for (const key of keys) {
          fireEvent.keyDown(m.stage, { key });
          wait();
        }
        const { x, y, k } = m.camera();
        const pattern = m.stage.querySelector('pattern')!;
        const n = (el: Element, name: string) => Number(el.getAttribute(name));
        const gap = 20 * k;
        const offBy = (a: number, b: number) => Math.abs((((a - b) % gap) + gap * 1.5) % gap - gap / 2);
        expect(n(pattern, 'width')).toBeCloseTo(gap, 3);
        expect(n(pattern, 'height')).toBeCloseTo(gap, 3);
        expect(offBy(n(pattern, 'x'), x)).toBeLessThan(1e-2);
        expect(offBy(n(pattern, 'y'), y)).toBeLessThan(1e-2);
        expect(n(pattern.querySelector('circle')!, 'r')).toBeCloseTo(0.6 * k, 4);
        expect(m.stage.querySelector(`rect[fill="url(#${pattern.id})"]`)).not.toBeNull();
        expect(other.stage.querySelector('pattern')!.id).not.toBe(pattern.id);
        m.unmount();
        other.unmount();
      }),
      small,
    ));
});
