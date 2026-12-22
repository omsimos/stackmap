import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DIAGRAM_KINDS } from '@stackmap/core';
import { LiveScene } from '../components/diagram/LiveScene';
import { Kinds } from '../components/landing/Kinds';
import { elements, mount } from './hooks';

vi.mock('react', async (original) => ({ ...(await original<object>()), ...(await import('./hooks')).hooks }));

const LAST = DIAGRAM_KINDS.length - 1;
const step = fc.oneof(
  fc.constantFrom('ArrowRight', 'ArrowLeft', 'Home', 'End').map((key) => ({ do: 'key' as const, key })),
  fc.nat(LAST).map((tab) => ({ do: 'click' as const, tab })),
  // The browser may report several crossings of a fast scroll at once.
  fc.constantFrom(1, 1, 1, 2, 3).map((crossings) => ({ do: 'scroll' as const, crossings })),
);

/** What the stage shows after each step, the first being the page as it loads. */
function play(steps: (typeof step extends fc.Arbitrary<infer S> ? S : never)[]) {
  let see: (entries: { isIntersecting: boolean }[]) => void = () => {};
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
  vi.stubGlobal('document', {});
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  const kinds = mount(
    () => Kinds({ checkout: {} }),
    (out) => {
      for (const { type, props } of elements(out)) if (props.ref && type !== 'i') (props.ref as { current: unknown }).current = { querySelectorAll: () => [] };
    },
  );
  let onScreen = false;
  const look = () => {
    const shown = elements(kinds.out());
    const scenes = shown.filter((e) => e.type === LiveScene).map((e) => e.props as unknown as Parameters<typeof LiveScene>[0]);
    return { onScreen, at: shown.filter((e) => e.props.role === 'tab').findIndex((e) => e.props['aria-selected']), plays: scenes.map((s) => s.play!), flows: scenes.map((s) => s.flow) };
  };
  const seen = [look()];
  for (const s of steps) {
    const shown = elements(kinds.out());
    if (s.do === 'key') kinds.act(() => (shown.find((e) => e.props.role === 'tablist')!.props.onKeyDown as (e: object) => void)({ key: s.key, preventDefault: () => {} }));
    else if (s.do === 'click') kinds.act(() => (shown.filter((e) => e.props.role === 'tab')[s.tab]!.props.onClick as () => void)());
    else kinds.act(() => see(Array.from({ length: s.crossings }, () => ({ isIntersecting: (onScreen = !onScreen) }))));
    seen.push(look());
  }
  kinds.unmount();
  return seen;
}

afterEach(() => vi.unstubAllGlobals());

describe('the landing’s five kinds', () => {
  it('loop the flow of the one shown, and only while the stage is on screen', () =>
    fc.assert(
      fc.property(fc.array(step, { maxLength: 10 }), (steps) => {
        for (const { onScreen, at, flows } of play(steps)) expect(flows).toEqual(DIAGRAM_KINDS.map((_, i) => onScreen && i === at));
      }),
    ));

  it('play the intro of the one shown when the stage first comes on screen', () =>
    fc.assert(
      fc.property(fc.array(step, { maxLength: 10 }), (steps) => {
        const seen = play(steps);
        const arrival = seen.findIndex((s) => s.onScreen);
        if (arrival < 0) return;
        const [before, after] = [seen[arrival - 1]!, seen[arrival]!];
        expect(after.plays).toEqual(before.plays.map((n, i) => (i === before.at ? n + 1 : n)));
      }),
    ));
});
