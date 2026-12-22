import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { sessions } from '../explore/draft.arbitrary';
import { ExploreProvider, useExplore, type Explore } from '../explore/ExploreContext';
import { isRouting, type ExploreAction } from '../explore/state';
import { HELD, isHeld } from './keys.arbitrary';
import { Toolbar } from './Toolbar';

vi.setConfig({ testTimeout: 20_000 });

const entrances = vi.hoisted(() => [] as boolean[]);
vi.mock('../motion/useEnter', async () => {
  const { useState } = await import('react');
  return { useEnter: (_ref: unknown, _play: unknown, enabled = true) => void useState(() => entrances.push(enabled)) };
});
beforeEach(() => void (entrances.length = 0));
afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

const runs = { numRuns: 40 };
const LENS = 'Filter by type';
const SEARCH = 'Search nodes (/)';
const labelled = (start: string) => document.querySelector<HTMLButtonElement>(`button[aria-label^="${start}"]`)!;
const searchBox = () => document.querySelector<HTMLInputElement>('[role="combobox"]');
const lens = () => document.querySelector('fieldset');

function open({ draft, actions = [] }: { draft: DiagramDraft; actions?: ExploreAction[] }) {
  cleanup();
  let latest!: Explore;
  function Probe() {
    latest = useExplore();
    return (
      <>
        <button type="button" aria-label="Beside the toolbar" />
        <input type="text" aria-label="a field" />
        <input type="checkbox" aria-label="a box to tick" />
        <div role="menu">
          <button type="button" aria-label="Item in a menu" />
        </div>
      </>
    );
  }
  render(
    <ExploreProvider draft={draft} syncHash={false}>
      <Toolbar theme="light" onToggleTheme={() => {}} exports={false} onPresent={() => {}} onFocus={() => {}} onHide={() => {}} />
      <Probe />
    </ExploreProvider>,
  );
  const send = (a: ExploreAction) => act(() => latest.dispatch(a));
  actions.forEach(send);
  return { now: () => latest, send };
}

/** What a person can do to the two popovers, mostly opening and leaving them; `detail` 0 is a click made with the keyboard. */
const gestures = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constantFrom('clickSearch' as const, 'clickLens' as const, 'clickLens' as const), detail: fc.constantFrom(0, 1) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('escape' as const, 'openSearchFromThePage' as const) }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constantFrom('slash' as const, 'closeSearchFromThePage' as const, 'type' as const, 'pressOutside' as const, 'tick' as const) }) },
);
const scripts = fc.array(gestures, { minLength: 8, maxLength: 12 });
type Gesture = typeof gestures extends fc.Arbitrary<infer G> ? G : never;

const perform = (g: Gesture, send: (a: ExploreAction) => void) => {
  if (g.do === 'clickSearch') fireEvent.click(labelled(SEARCH), { detail: g.detail });
  else if (g.do === 'clickLens') fireEvent.click(labelled(LENS), { detail: g.detail });
  else if (g.do === 'slash') fireEvent.keyDown(document.body, { key: '/' });
  else if (g.do === 'openSearchFromThePage') send({ type: 'search', query: 'n' });
  else if (g.do === 'closeSearchFromThePage') send({ type: 'search', query: null });
  else if (g.do === 'type') searchBox() && fireEvent.change(searchBox()!, { target: { value: 'n1' } });
  else if (g.do === 'escape') fireEvent.keyDown(searchBox() ?? (lens() ? labelled(LENS) : document.body), { key: 'Escape' });
  else if (g.do === 'pressOutside') fireEvent.pointerDown(labelled('Beside'));
  else if (lens()) fireEvent.click(lens()!.querySelector('input')!);
};

describe('the toolbar’s popovers', () => {
  it('open one at a time and only when asked for, and each button says whether its own is open', () =>
    fc.assert(
      fc.property(sessions, scripts, (session, script) => {
        const { send } = open({ draft: session.draft });
        for (const g of script) {
          const before = { search: !!searchBox(), lens: !!lens() };
          perform(g, send);
          const after = { search: !!searchBox(), lens: !!lens() };
          expect(after.search && after.lens).toBe(false);
          expect(labelled(SEARCH)).toHaveAttribute('aria-expanded', String(after.search));
          expect(labelled(LENS)).toHaveAttribute('aria-expanded', String(after.lens));
          if (after.lens && !before.lens) expect(g.do).toBe('clickLens');
          if (after.search && !before.search) expect(['clickSearch', 'slash', 'openSearchFromThePage']).toContain(g.do);
          if (g.do === 'escape' || g.do === 'pressOutside') expect(after).toEqual({ search: false, lens: false });
          if (g.do === 'escape' && (before.search || before.lens)) expect(labelled(before.search ? SEARCH : LENS)).toHaveFocus();
        }
      }),
      runs,
    ));

  it('grow out of their button for a pointer and appear at once for the keyboard', () =>
    fc.assert(
      fc.property(sessions, scripts, (session, script) => {
        const { send } = open({ draft: session.draft });
        for (const g of script) {
          const before = { search: !!searchBox(), lens: !!lens() };
          entrances.length = 0;
          perform(g, send);
          const opened = (searchBox() && !before.search) || (lens() && !before.lens);
          if (opened && 'detail' in g) expect(entrances).toEqual([g.detail > 0]);
          if (opened && g.do === 'slash') expect(entrances).toEqual([false]);
          if (!opened) expect(entrances).toEqual([]);
        }
      }),
      runs,
    ));

  it('search keeps one result marked while there are any, says so to a screen reader, and Enter picks that one', () =>
    fc.assert(
      fc.property(sessions, fc.array(fc.oneof(fc.constantFrom('ArrowDown', 'ArrowUp'), fc.constantFrom('', 'n', 'n1', 'zz', ' ').map((text) => ({ text }))), { maxLength: 12 }), (session, script) => {
        const { now } = open({ draft: session.draft });
        fireEvent.keyDown(document.body, { key: '/' });
        const box = searchBox()!;
        for (const step of script) {
          if (typeof step === 'string') fireEvent.keyDown(box, { key: step });
          else fireEvent.change(box, { target: { value: step.text } });
          const list = document.querySelector('[role="listbox"]');
          expect(box.getAttribute('aria-controls')).toBe(list?.id ?? null);
          const options = [...document.querySelectorAll('[role="option"]')];
          const marked = options.filter((o) => o.getAttribute('aria-selected') === 'true');
          expect(box).toHaveAttribute('aria-expanded', String(options.length > 0));
          expect(marked).toHaveLength(options.length ? 1 : 0);
          expect(box.getAttribute('aria-activedescendant')).toBe(marked[0]?.id ?? null);
        }
        const marked = box.getAttribute('aria-activedescendant');
        fireEvent.keyDown(box, { key: 'Enter' });
        expect(now().state.selected).toBe(marked ? marked.replace('sm-result-', '') : null);
      }),
      runs,
    ));
});

describe('the toolbar’s modes', () => {
  it('presses Trace or Route for the mode that is on, and Trace waits while a route is picked or shown', () =>
    fc.assert(
      fc.property(sessions, (session) => {
        const { now } = open(session);
        const { mode } = now().state;
        const trace = labelled('Trace');
        expect(trace).toHaveAttribute('aria-pressed', String(mode.kind === 'trace'));
        expect(labelled('Route')).toHaveAttribute('aria-pressed', String(isRouting(mode)));
        expect(trace.disabled).toBe(isRouting(mode));
        fireEvent.click(trace);
        if (isRouting(mode)) expect(now().state.mode).toBe(mode);
      }),
      runs,
    ));

  it('tells what to pick next while a route is being picked, in phrases a screen reader reads apart', () =>
    fc.assert(
      fc.property(sessions, (session) => {
        const { now } = open(session);
        const { kind } = now().state.mode;
        const hint = document.querySelector('[role="status"]')!;
        const expected = { pickStart: 'Pick where the route starts Esc cancels', pickEnd: 'Now pick where it ends Esc cancels' }[kind as 'pickStart' | 'pickEnd'] ?? '';
        expect(hint.textContent!.replace(/\s+/g, ' ')).toBe(expected);
      }),
      runs,
    ));

  it('ends a route with Escape from whatever has focus, once an open popover has had its own', () =>
    fc.assert(
      fc.property(sessions, fc.boolean(), fc.nat(), (session, withLens, at) => {
        const { now, send } = open(session);
        send({ type: 'search', query: null });
        if (!isRouting(now().state.mode)) send({ type: 'toggleRoute' });
        if (withLens) fireEvent.click(labelled(LENS));
        const places = [document.body, ...document.querySelectorAll<HTMLElement>('button:not(:disabled), input[type="checkbox"]')];
        const place = places[at % places.length]!;
        place.focus();
        fireEvent.keyDown(place, { key: 'Escape' });
        if (isRouting(now().state.mode)) fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
        expect(isRouting(now().state.mode)).toBe(false);
      }),
      runs,
    ));

  it('leaves Escape in a text field to that field, with a popover open or not', () =>
    fc.assert(
      fc.property(sessions, fc.constantFrom(null, LENS, SEARCH), (session, popover) => {
        const { now } = open(session);
        if (popover) fireEvent.click(labelled(popover));
        const before = { state: now().state, lens: !!lens() };
        expect(fireEvent.keyDown(document.querySelector('input[aria-label="a field"]')!, { key: 'Escape' })).toBe(true);
        expect({ state: now().state, lens: !!lens() }).toEqual(before);
      }),
      runs,
    ));

  it('offers playback exactly while a connection is there to play it and motion is allowed, and lets a running flow be stopped', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
    Element.prototype.animate = vi.fn();
    let reducedMotion = false;
    return fc.assert(
      fc.property(sessions, (session) => {
        const { now, send } = open(session);
        for (const reduced of [false, false, true, true]) {
          reducedMotion = reduced;
          send({ type: 'togglePlay' });
          const { state, emphasis } = now();
          const edges = [...emphasis.edges.values()];
          const somethingPlays = state.mode.kind === 'route' || state.selected ? edges.some((e) => e.tint) : edges.some((e) => !e.dim);
          const play = labelled('Play the flow');
          expect(play.disabled).toBe(reduced || (!state.playing && !somethingPlays));
          expect(play).toHaveAttribute('aria-pressed', String(state.playing && !reduced));
        }
      }),
      runs,
    );
  });
});

describe('single-key shortcuts', () => {
  it('act once per press, and leave a chord, a held key, a text field and an open menu alone', () =>
    fc.assert(
      fc.property(sessions, fc.constantFrom('r', 'R', '/'), (session, key) => {
        const { now, send } = open({ draft: session.draft });
        const places = { page: document.body, button: labelled('Beside'), field: document.querySelector<HTMLInputElement>('input[type="text"]')!, checkbox: document.querySelector<HTMLInputElement>('input[type="checkbox"]')!, menu: labelled('Item') };
        for (const held of HELD) {
          for (const [place, target] of Object.entries(places)) {
            send({ type: 'search', query: null });
            const before = isRouting(now().state.mode);
            const untouched = fireEvent.keyDown(target, { key, ...held });
            const ignored = isHeld(held) || place === 'field' || place === 'menu';
            expect({ held, place, untouched }).toEqual({ held, place, untouched: ignored });
            expect(isRouting(now().state.mode)).toBe(!ignored && key !== '/' ? !before : before);
            expect(now().state.query).toBe(!ignored && key === '/' ? '' : null);
          }
        }
      }),
      { numRuns: 6 },
    ));
});
