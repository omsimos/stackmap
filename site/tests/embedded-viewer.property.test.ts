import { useReducer, type ReactElement } from 'react';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Explore } from '@stackmap/viewer/src/explore/ExploreContext';
import { explore, INITIAL, type ExploreAction } from '@stackmap/viewer/src/explore/state';
import { EmbeddedViewer } from '../components/viewer/EmbeddedViewer';
import { useTry, type Try } from '../components/viewer/useTry';
import { elements, mount } from './hooks';

vi.mock('react', async (original) => ({ ...(await original<object>()), ...(await import('./hooks')).hooks }));
const viewer = vi.hoisted(() => ({ explorer: {} as Pick<Explore, 'state' | 'dispatch'> }));
vi.mock('@stackmap/viewer/src/explore/ExploreContext', async (original) => ({ ...(await original<object>()), useExplore: () => viewer.explorer }));

/** Mounts what `component` returns inside an explorer of its own, with no diagram behind it. */
const inViewer = <T>(component: () => T, commit?: (out: T) => void) =>
  mount(() => {
    const [state, dispatch] = useReducer(explore, INITIAL);
    viewer.explorer = { state, dispatch };
    return component();
  }, commit);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the flow of an embedded viewer', () => {
  const INTRO_MS = 1100;
  const step = fc.oneof(
    fc.constant({ do: 'press' as const }),
    // The browser may report several crossings of a fast scroll at once.
    fc.constantFrom(1, 1, 1, 2, 3).map((crossings) => ({ do: 'scroll' as const, crossings })),
    fc.constantFrom(300, 600, 1200).map((ms) => ({ do: 'wait' as const, ms })),
  );

  it('starts after its intro, does as the reader last left it, and never plays out of sight unless started there', () =>
    fc.assert(
      fc.property(fc.array(step, { minLength: 3, maxLength: 12 }), fc.constantFrom(false, false, false, true), (steps, reducedMotion) => {
        let see: (entries: { isIntersecting: boolean }[]) => void = () => {};
        vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
        vi.stubGlobal(
          'Element',
          class {
            animate() {}
          },
        );
        vi.stubGlobal(
          'IntersectionObserver',
          class {
            constructor(run: typeof see) {
              see = run;
            }
            observe() {}
            disconnect() {}
          },
        );
        const { type: Frame, props } = (EmbeddedViewer({ diagram: { draft: { title: 'x' } }, still: {} } as Parameters<typeof EmbeddedViewer>[0]) as ReactElement<{ children: ReactElement<object, (p: object) => ReactElement> }>).props.children;
        const frame = inViewer(
          () => Frame(props),
          (out) => {
            for (const e of elements(out)) if (e.props.ref) (e.props.ref as { current: unknown }).current = {};
          },
        );

        let [onScreen, startedOutOfSight, waited] = [false, false, 0];
        let wanted: boolean | undefined;
        const due = () => (wanted ?? (waited >= INTRO_MS && !reducedMotion)) && (onScreen || startedOutOfSight);
        for (const s of steps) {
          if (s.do === 'press') {
            wanted = !viewer.explorer.state.playing;
            startedOutOfSight = !onScreen;
            frame.act(() => viewer.explorer.dispatch({ type: 'togglePlay' }));
          } else if (s.do === 'wait') {
            waited += s.ms;
            frame.act(() => vi.advanceTimersByTime(s.ms));
          } else {
            const entries = Array.from({ length: s.crossings }, () => ({ isIntersecting: (onScreen = !onScreen) }));
            startedOutOfSight = false;
            frame.act(() => see(entries));
          }
          expect(viewer.explorer.state.playing).toBe(due());
        }
        frame.unmount();
      }),
      { numRuns: 500 },
    ));
});

describe('the buttons beside an embedded viewer', () => {
  const MODES: Try[] = ['select', 'trace', 'route', 'find', 'views'];
  const press = fc.constantFrom<Try>('play', 'play', ...MODES).map((button) => ({ button }));
  const inTheViewer = fc
    .constantFrom<ExploreAction>(
      { type: 'togglePlay' },
      { type: 'togglePlay' },
      { type: 'clear' },
      { type: 'select', id: 'api' },
      { type: 'select', id: null },
      { type: 'toggleTrace' },
      { type: 'toggleRoute' },
      { type: 'search', query: 'a' },
      { type: 'search', query: null },
      { type: 'view', id: 'checkout' },
      { type: 'view', id: null },
    )
    .map((action) => ({ action }));

  it('describe Play from its press until the flow stops or the mode changes, and otherwise the mode that is on', () =>
    fc.assert(
      fc.property(fc.array(fc.oneof(press, inTheViewer), { maxLength: 12 }), (steps) => {
        const bar = inViewer(useTry);
        const mode = () => MODES.find((id) => bar.out().on(id)) ?? null;
        let playPressed = false;
        for (const s of steps) {
          const before = mode();
          bar.act(() => ('button' in s ? bar.out().go(s.button) : viewer.explorer.dispatch(s.action)));
          if ('button' in s && s.button === 'play') playPressed = true;
          if (!viewer.explorer.state.playing || mode() !== before) playPressed = false;
          expect(bar.out().shown).toBe(playPressed ? 'play' : mode());
        }
      }),
      { numRuns: 500 },
    ));
});
