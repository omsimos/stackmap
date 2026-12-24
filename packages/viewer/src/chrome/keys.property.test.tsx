import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as fc from 'fast-check';
import { useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagramCanvas } from '../canvas/DiagramCanvas';
import { ExploreProvider } from '../explore/ExploreContext';
import { ViewerScope } from '../explore/scope';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { Inspector } from './Inspector';
import { Toolbar } from './Toolbar';
import { ViewerShell } from './ViewerShell';

vi.setConfig({ testTimeout: 30_000 });

const runs = { numRuns: 40 };

beforeEach(() => {
  innerWidth = 1440;
});

/** The viewer framed in someone else's page, as on the website: its keys act only while focus is inside it. */
function Embedded() {
  const root = useRef<HTMLDivElement>(null);
  return (
    <ExploreProvider draft={commerceApiLayout.draft} syncHash={false}>
      <ViewerScope value={root}>
        <div ref={root}>
          <DiagramCanvas diagram={commerceApiLayout}>
            <Toolbar theme="light" onToggleTheme={() => {}} exports={false} />
          </DiagramCanvas>
          <Inspector placement="static" />
        </div>
      </ViewerScope>
    </ExploreProvider>
  );
}

function open(embedded = false) {
  cleanup();
  history.replaceState(null, '', location.pathname);
  render(embedded ? <Embedded /> : <ViewerShell diagram={commerceApiLayout} theme="light" onToggleTheme={() => {}} />);
}

const FOCUSABLE = 'button:not(:disabled), a[href], input, [tabindex]';
/** What a click does to focus: it goes to the nearest thing around that takes it, else to the page. */
const focusFrom = (el: Element) =>
  act(() => {
    const taker = el.closest<HTMLElement>(FOCUSABLE);
    if (taker) taker.focus();
    else (document.activeElement as HTMLElement).blur();
  });
/** Focuses the nth thing on screen that takes focus and isn't typed in; the page itself is one of them. */
const focusOn = (n: number) => {
  const places = [document.body, ...document.querySelectorAll('button:not(:disabled), a[href], input[type="checkbox"], .sm-card, .sm-stage')];
  focusFrom(places[n % places.length]!);
};
const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
const searchBox = () => screen.queryByRole('combobox', { name: 'Search nodes' });
const picking = () => screen.queryByText('Pick where the route starts');

describe('R, / and Escape', () => {
  it('work from any control, with the toolbar on screen or folded away', () =>
    fc.assert(
      fc.property(fc.subarray(['z', 'h']), fc.tuple(fc.nat(), fc.nat(), fc.nat()), (first, at) => {
        open();
        first.forEach(press);
        focusOn(at[0]);
        press('r');
        expect(picking()).toBeInTheDocument();
        focusOn(at[1]);
        press('Escape');
        expect(picking()).toBeNull();
        focusOn(at[2]);
        press('/');
        expect(searchBox()).toHaveFocus();
      }),
      runs,
    ));
});

describe('Escape', () => {
  const at = fc.oneof({ weight: 3, arbitrary: fc.nat() }, { weight: 1, arbitrary: fc.constantFrom('its padding' as const, 'its field' as const) });

  it('closes an open popover and nothing else, wherever focus is, and gives focus back only when it was in the toolbar', () =>
    fc.assert(
      fc.property(fc.constantFrom('Filter by type', 'Search nodes'), fc.nat(5), at, fc.boolean(), (name, nth, place, embedded) => {
        open(embedded);
        const card = document.querySelectorAll('.sm-card')[nth]!;
        fireEvent.click(card);
        const button = document.querySelector(`button[aria-label^="${name}"]`)!;
        fireEvent.click(button);
        const popover = searchBox()?.parentElement ?? screen.getByRole('group', { name: 'Show node types' });
        if (place === 'its padding') focusFrom(popover);
        else if (place === 'its field') focusFrom(popover.querySelector('input')!);
        else focusOn(place);
        fc.pre(!embedded || document.activeElement !== document.body || place === 'its padding');
        const before = document.activeElement;
        const inToolbar = button.parentElement!.contains(before);
        press('Escape');
        expect(popover).not.toBeInTheDocument();
        expect(card).toHaveAttribute('aria-pressed', 'true');
        expect(document.activeElement).toBe(inToolbar ? button : before);
        if (inToolbar) fireEvent.keyDown(button, { key: 'Escape', repeat: true });
        expect(card).toHaveAttribute('aria-pressed', 'true');
      }),
      { numRuns: 80 },
    ));
});

describe('Escape with nothing open', () => {
  it('clears the selection from any control, and puts focus on the card when the inspector had it', () =>
    fc.assert(
      fc.property(fc.nat(5), fc.nat(), fc.boolean(), (nth, place, embedded) => {
        open(embedded);
        const card = document.querySelectorAll<HTMLElement>('.sm-card')[nth]!;
        fireEvent.click(card);
        focusOn(place);
        fc.pre(!embedded || document.activeElement !== document.body);
        const before = document.activeElement;
        const inInspector = screen.getByRole('complementary', { name: 'Inspector' }).contains(before);
        press('Escape');
        expect(card).toHaveAttribute('aria-pressed', 'false');
        expect(document.activeElement).toBe(inInspector ? card : before);
      }),
      { numRuns: 80 },
    ));
});

describe('a route ended from the inspector', () => {
  it('puts focus on the card it starts from, by its button or by Escape', () =>
    fc.assert(
      fc.property(fc.nat(5), fc.option(fc.nat(5), { nil: undefined }), fc.boolean(), fc.boolean(), (from, to, byKey, embedded) => {
        fc.pre(from !== to);
        open(embedded);
        const cards = document.querySelectorAll<HTMLElement>('.sm-card');
        fireEvent.click(document.querySelector('button[aria-label^="Route between"]')!);
        fireEvent.click(cards[from]!);
        if (to !== undefined) fireEvent.click(cards[to]!);
        const end = screen.getByRole('button', { name: 'End the route (Esc)' });
        focusFrom(end);
        if (byKey) press('Escape');
        else fireEvent.click(end);
        expect(end).not.toBeInTheDocument();
        expect(cards[from]).toHaveFocus();
        expect(cards[from]).toHaveAttribute('aria-pressed', 'false');
      }),
      runs,
    ));
});

describe('a search', () => {
  it('keeps what was typed when / is pressed again from outside its box, and goes back to it', () =>
    fc.assert(
      fc.property(fc.constantFrom('', 'n', 'orders', ' '), fc.nat(), (typed, place) => {
        open();
        press('/');
        fireEvent.change(searchBox()!, { target: { value: typed } });
        focusOn(place);
        press('/');
        expect(searchBox()).toHaveFocus();
        expect(searchBox()).toHaveValue(typed);
      }),
      runs,
    ));

  const step = fc.oneof(
    { weight: 3, arbitrary: fc.constant('search' as const) },
    { weight: 3, arbitrary: fc.record({ click: fc.constantFrom('Present', 'Hide the toolbar', 'Show the toolbar', 'End presentation', 'Filter by type', 'Focus on the canvas') }) },
    { weight: 2, arbitrary: fc.record({ key: fc.constantFrom('f', 'h', 'z', 'Escape'), at: fc.nat() }) },
  );

  it('dims the diagram only while its box is on screen, and hiding the toolbar takes the box and the filter away', () =>
    fc.assert(
      fc.property(fc.array(step, { minLength: 2, maxLength: 8 }), (script) => {
        open();
        const folded = () => !!screen.queryByRole('button', { name: 'Show the toolbar (H)' });
        for (const s of script) {
          const before = folded();
          if (s === 'search') {
            press('/');
            if (searchBox()) fireEvent.change(searchBox()!, { target: { value: 'orders' } });
          } else if ('click' in s) {
            const button = document.querySelector(`button[aria-label^="${s.click}"]`);
            if (button) fireEvent.click(button);
          } else {
            focusOn(s.at);
            press(s.key);
          }
          if (folded() && !before) expect(searchBox() ?? screen.queryByRole('group', { name: 'Show node types' })).toBeNull();
          if (!searchBox()) expect(document.querySelectorAll('.sm-card[data-emphasis="dim"]')).toHaveLength(0);
        }
      }),
      { numRuns: 80 },
    ));
});
