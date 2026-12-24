import { act, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { StrictMode, useMemo, useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaidOutDiagram } from '@stackmap/core';
import { laidOut } from '../canvas/diagram.arbitrary';
import { toScene } from '../canvas/scene';
import { SceneLayers } from '../canvas/SceneLayers';
import type { Camera } from '../canvas/useZoom';
import { CameraProvider } from '../canvas/ViewportContext';
import { DispatchProvider } from '../explore/ExploreContext';
import { popIn, settleAll } from './motion';
import { useSceneReveal } from './useSceneReveal';

interface Playing {
  el: Element;
  keyframes: Keyframe[];
  delay: number;
  duration: number;
  cancelled: boolean;
  finish: () => void;
}
let started: Playing[] = [];
let reduced = false;

beforeEach(() => {
  started = [];
  reduced = false;
  vi.stubGlobal('matchMedia', () => ({ matches: reduced }));
  Element.prototype.animate = function (this: Element, keyframes, options) {
    const { delay, duration } = options as { delay: number; duration: number };
    let finish = () => {};
    let fail = (_: Error) => {};
    const finished = new Promise<void>((resolve, reject) => ((finish = resolve), (fail = reject)));
    finished.catch(() => {});
    const one: Playing = { el: this, keyframes: keyframes as Keyframe[], delay, duration, cancelled: false, finish };
    started.push(one);
    return { finished, cancel: () => ((one.cancelled = true), fail(new Error('cancelled'))) } as unknown as Animation;
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

const nowhere = {} as Camera;
const calm = { active: false, nodes: new Map(), edges: new Map() };
function Canvas({ diagram, restored = false }: { diagram: LaidOutDiagram; restored?: boolean }) {
  const scene = useMemo(() => toScene(diagram), [diagram]);
  const root = useRef<HTMLDivElement>(null);
  useSceneReveal(root, scene, restored);
  return (
    <DispatchProvider value={() => {}}>
      <CameraProvider value={nowhere}>
        <div ref={root}>
          <SceneLayers scene={scene} emphasis={calm} selected={null} />
        </div>
      </CameraProvider>
    </DispatchProvider>
  );
}

const PARTS = '.sm-frame, .sm-card, .sm-handle, .sm-edge-label, path[data-edge-id], [data-start-mark], [data-activation]';
const DRAWING = '[data-drawing], [pathLength], [stroke-dasharray]';
const running = () => started.filter((a) => !a.cancelled);
const names = (list: Playing[]) => list.map((a) => `${a.el.tagName} ${a.el.getAttribute('data-card-id') ?? a.el.getAttribute('data-edge-id') ?? a.el.getAttribute('data-edge-label') ?? a.el.getAttribute('data-frame-id') ?? a.el.className}`).sort();
const delayOf = (root: ParentNode, sel: string) => {
  const el = root.querySelector(sel);
  return running().find((a) => a.el === el)?.delay;
};
const runs = { numRuns: 30 };

describe('the intro', () => {
  it('brings in every part of the diagram, each once, within the same time however big it is', () =>
    fc.assert(
      fc.property(fc.oneof(laidOut(), laidOut(['sequence'])), fc.boolean(), (d, strict) => {
        started = [];
        const canvas = <Canvas diagram={d} />;
        const { container, unmount } = render(strict ? <StrictMode>{canvas}</StrictMode> : canvas);
        expect(new Set(running().map((a) => a.el))).toEqual(new Set(container.querySelectorAll(PARTS)));
        expect(running()).toHaveLength(container.querySelectorAll(PARTS).length);
        for (const a of running()) expect(a.delay + a.duration).toBeLessThanOrEqual(1200);
        unmount();
        expect(running()).toEqual([]);
      }),
      runs,
    ));

  it('a dot or a start mark arrives with its card, and a connection only once both its cards are on their way', () =>
    fc.assert(
      fc.property(laidOut(), (d) => {
        started = [];
        const { container, unmount } = render(<Canvas diagram={d} />);
        const card = (id: string) => delayOf(container, `.sm-card[data-card-id="${id}"]`)!;
        for (const a of running()) {
          const owner = a.el.getAttribute('data-handle-of') ?? a.el.getAttribute('data-start-mark');
          if (owner) expect(a.delay).toBe(card(owner));
        }
        for (const e of d.draft.edges) {
          const line = delayOf(container, `path[data-edge-id="${e.id}"]`)!;
          expect(line).toBeGreaterThan(Math.max(card(e.from), card(e.to)));
          if (e.label) expect(delayOf(container, `[data-edge-label="${e.id}"]`)).toBeGreaterThan(line);
        }
        unmount();
      }),
      runs,
    ));

  it('an activation bar arrives with the message that opens it', () =>
    fc.assert(
      fc.property(laidOut(['sequence']), (d) => {
        started = [];
        const { container, unmount } = render(<Canvas diagram={d} />);
        const bars = [...container.querySelectorAll('[data-activation]')];
        for (const [i, { participant, rect }] of d.sequence!.activations.entries()) {
          const lands = (id: string) => d.edges[id]!.at(-1)!.y;
          const opens = d.draft.edges.find((e) => e.to === participant && lands(e.id) >= rect.y && lands(e.id) <= rect.y + rect.height);
          if (opens) expect(running().find((a) => a.el === bars[i])!.delay).toBe(delayOf(container, `path[data-edge-id="${opens.id}"]`));
        }
        unmount();
      }),
      { numRuns: 60 },
    ));

  it('a dashed or dotted connection fades in; only a solid one draws', () =>
    fc.assert(
      fc.property(laidOut(), (d) => {
        const { container, unmount } = render(<Canvas diagram={d} />);
        for (const e of d.draft.edges) {
          const drawing = container.querySelector(`path[data-edge-id="${e.id}"]`)!.matches(DRAWING);
          expect(drawing).toBe((e.kind ?? 'sync') === 'sync');
        }
        unmount();
      }),
      runs,
    ));

  it('each connection is back to plain CSS as soon as its own drawing ends', () =>
    fc.assert(
      fc.property(laidOut(), fc.array(fc.nat(8), { maxLength: 5 }), async (d, order) => {
        started = [];
        const { container, unmount } = render(<Canvas diagram={d} />);
        const drawing = new Set(container.querySelectorAll(DRAWING));
        for (const i of order) {
          const next = [...drawing][i % (drawing.size || 1)];
          if (!next) break;
          running().find((a) => a.el === next)!.finish();
          await act(async () => {});
          drawing.delete(next);
          expect(new Set(container.querySelectorAll(DRAWING))).toEqual(drawing);
        }
        unmount();
      }),
      runs,
    ));

  it('settling the page, as an export does, stops everything and leaves no half-drawn line', () =>
    fc.assert(
      fc.property(laidOut(), async (d) => {
        started = [];
        const { container, unmount } = render(<Canvas diagram={d} />);
        popIn(document.createElement('div'), '0 0');
        await settleAll();
        expect(running()).toEqual([]);
        expect(container.querySelectorAll(DRAWING)).toHaveLength(0);
        unmount();
      }),
      runs,
    ));

  it('with reduced motion nothing animates', () =>
    fc.assert(
      fc.property(laidOut(), (d) => {
        started = [];
        reduced = true;
        const { container, unmount } = render(<Canvas diagram={d} />);
        expect(started).toEqual([]);
        expect(container.querySelectorAll(DRAWING)).toHaveLength(0);
        unmount();
      }),
      runs,
    ));
});

describe('after a change', () => {
  const without = (d: LaidOutDiagram, gone: ReadonlySet<string>): LaidOutDiagram => {
    const nodes = d.draft.nodes.filter((n, i) => i === 0 || !gone.has(n.id));
    const kept = new Set(nodes.map((n) => n.id));
    return { ...d, draft: { ...d.draft, nodes, edges: d.draft.edges.filter((e) => !gone.has(e.id) && kept.has(e.from) && kept.has(e.to)) } };
  };
  const change = laidOut().chain((d) => {
    const ids = [...d.draft.nodes, ...d.draft.edges].map((x) => x.id);
    return fc.tuple(fc.constant(d), fc.subarray(ids).map((gone) => without(d, new Set(gone))));
  });
  const fresh = (before: LaidOutDiagram, after: LaidOutDiagram, root: ParentNode) => {
    const [cards, edges] = [new Set(before.draft.nodes.map((n) => n.id)), new Set(before.draft.edges.map((e) => e.id))];
    return [...root.querySelectorAll('.sm-card, path[data-edge-id]')].filter((el) =>
      el.matches('.sm-card') ? !cards.has(el.getAttribute('data-card-id')!) : !edges.has(el.getAttribute('data-edge-id')!),
    );
  };
  const revealed = () => new Set(running().map((a) => a.el).filter((el) => el.matches('.sm-card, path[data-edge-id]')));

  it('only cards and connections that were not there before animate in', () =>
    fc.assert(
      fc.property(change, fc.boolean(), fc.boolean(), ([whole, part], growing, strict) => {
        const [before, after] = growing ? [part, whole] : [whole, part];
        const show = (d: LaidOutDiagram) => (strict ? <StrictMode><Canvas diagram={d} /></StrictMode> : <Canvas diagram={d} />); // prettier-ignore
        const { container, rerender, unmount } = render(show(before));
        started = [];
        rerender(show(after));
        expect(revealed()).toEqual(new Set(fresh(before, after, container)));
        unmount();
      }),
      runs,
    ));

  it('a page restored by a live reload animates nothing it was already showing', () =>
    fc.assert(
      fc.property(change, fc.boolean(), ([whole, part], strict) => {
        const live = document.createElement('script');
        live.id = 'stackmap-live';
        live.type = 'application/json';
        live.textContent = JSON.stringify({ events: '/events', build: 'a' });
        document.body.append(live);
        render(<Canvas diagram={part} />).unmount();
        started = [];
        const canvas = <Canvas diagram={whole} restored />;
        const { container, unmount } = render(strict ? <StrictMode>{canvas}</StrictMode> : canvas);
        expect(names(running().filter((a) => a.el.matches('.sm-card, path[data-edge-id]')))).toEqual(
          names(fresh(part, whole, container).map((el) => ({ el }) as Playing)),
        );
        unmount();
        live.remove();
        sessionStorage.clear();
      }),
      runs,
    ));
});
