import { act, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildGraph } from '../explore/graph';
import { emphasis } from '../explore/emphasis';
import { INITIAL, SPEEDS } from '../explore/state';
import { pointAt, pulseFrame, type Flow } from '../motion/flow';
import { flowOf } from '../motion/flowOf';
import { createInFlight, InFlightProvider } from '../motion/inFlight';
import { int, laidOut } from './diagram.arbitrary';
import { FlowLayer, playingClock, type FlowClock } from './FlowLayer';
import { toScene } from './scene';

const everything: fc.Arbitrary<Flow> = laidOut().map((d) => {
  const graph = buildGraph(d.draft.nodes.map((n) => n.id), d.draft.edges, { timed: d.draft.kind === 'sequence' });
  return flowOf(toScene(d), graph, INITIAL, emphasis(d.draft, graph, INITIAL));
});

let frames: Map<number, FrameRequestCallback>;
let now: number;
const nextFrame = (dt: number) => {
  now += dt;
  const due = [...frames.values()];
  frames.clear();
  act(() => due.forEach((f) => f(now)));
};
beforeEach(() => {
  frames = new Map();
  now = 0;
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => (frames.set(++id, f), id));
  vi.stubGlobal('cancelAnimationFrame', (n: number) => void frames.delete(n));
});
afterEach(() => vi.unstubAllGlobals());

const visible = (el: Element | null) => !!el && (el as SVGElement).style.visibility !== 'hidden';

describe('playback', () => {
  it('changing the speed carries on from where the flow is: each frame moves it by its own length times the speed', () =>
    fc.assert(
      fc.property(fc.array(fc.tuple(int(1, 100), fc.constantFrom(...SPEEDS)), { minLength: 1, maxLength: 30 }), (steps) => {
        let speed: number = 1;
        const drawn: number[] = [];
        const stop = playingClock(() => speed)((ms) => void drawn.push(ms!));
        nextFrame(16);
        for (const [dt, s] of steps) {
          speed = s;
          nextFrame(dt);
          expect(drawn.at(-1)! - drawn.at(-2)!).toBeCloseTo(dt * s, 6);
        }
        expect(drawn[0]).toBe(0);
        stop();
        const count = drawn.length;
        nextFrame(16);
        expect(drawn).toHaveLength(count);
      }),
    ));

  it('a new speed never restarts the flow on the canvas', () =>
    fc.assert(
      fc.property(everything, fc.array(fc.tuple(int(1, 100), fc.constantFrom(...SPEEDS)), { minLength: 1, maxLength: 8 }), (flow, steps) => {
        const store = createInFlight();
        const layer = (speed: number) => (
          <InFlightProvider value={store}>
            <FlowLayer flow={flow} width={100} height={100} speed={speed} />
          </InFlightProvider>
        );
        const { container, rerender, unmount } = render(layer(1));
        nextFrame(16);
        let ms = 0;
        for (const [dt, s] of steps) {
          rerender(layer(s));
          nextFrame(dt);
          ms += dt * s;
          const flying = flow.pulses.flatMap((p) => {
            const head = pulseFrame(flow, p, ms)?.head;
            return head == null ? [] : [{ id: p.id, at: pointAt(p.path, head) }];
          });
          expect([...store.get()]).toEqual(flying.map((f) => f.id));
          for (const { id, at } of flying) expect(container.querySelector(`[data-pulse="${id}"] [data-part="head"]`)).toHaveAttribute('transform', `translate(${at.x} ${at.y})`);
        }
        unmount();
        expect([...store.get()]).toEqual([]);
        expect(frames.size).toBe(0);
      }),
      { numRuns: 60 },
    ));
});

describe('the layer', () => {
  it('draws every pulse as its frame says, on its path, and nothing when stopped', () =>
    fc.assert(
      fc.property(everything, fc.array(fc.option(int(0, 40_000)), { minLength: 1, maxLength: 6 }), (flow, times) => {
        let draw: (ms: number | null) => void = () => {};
        const clock: FlowClock = (d) => ((draw = d), () => {});
        const { container, unmount } = render(<FlowLayer flow={flow} width={100} height={100} clock={clock} />);
        for (const ms of times) {
          draw(ms);
          for (const p of flow.pulses) {
            const el = container.querySelector(`[data-pulse="${p.id}"]`)!;
            const part = (name: string) => el.querySelector(`[data-part="${name}"]`);
            const f = ms === null ? null : pulseFrame(flow, p, ms);
            expect(visible(el)).toBe(!!f);
            if (!f) continue;
            expect(visible(part('flash'))).toBe(f.depart !== null);
            expect(visible(part('trail'))).toBe(f.trail !== null);
            expect(visible(part(p.glow ? 'glow' : 'ripple'))).toBe(f.land !== null);
            expect(visible(part('head'))).toBe(f.head !== null);
            if (f.head === null) continue;
            const at = pointAt(p.path, f.head);
            expect(part('head')).toHaveAttribute('transform', `translate(${at.x} ${at.y})`);
          }
        }
        unmount();
      }),
      { numRuns: 60 },
    ));

  it('each diagram says which of its own edges are in flight; one driven by a page’s clock says nothing', () =>
    fc.assert(
      fc.property(everything, everything, int(1, 5000), (a, b, ms) => {
        const stores = [createInFlight(), createInFlight(), createInFlight()] as const;
        const borrowed: FlowClock = (draw) => (draw(ms), () => {});
        const { unmount } = render(
          <>
            {[a, b].map((flow, i) => (
              <InFlightProvider key={i} value={stores[i]!}>
                <FlowLayer flow={flow} width={100} height={100} />
              </InFlightProvider>
            ))}
            <InFlightProvider value={stores[2]}>
              <FlowLayer flow={a} width={100} height={100} clock={borrowed} />
            </InFlightProvider>
          </>,
        );
        nextFrame(16);
        nextFrame(ms);
        const flying = (flow: Flow) => flow.pulses.filter((p) => pulseFrame(flow, p, ms)?.head != null).map((p) => p.id);
        expect(stores.map((s) => [...s.get()])).toEqual([flying(a), flying(b), []]);
        unmount();
      }),
      { numRuns: 60 },
    ));
});
