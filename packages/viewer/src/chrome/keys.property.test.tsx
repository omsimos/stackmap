import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { ViewerShell } from './ViewerShell';

vi.setConfig({ testTimeout: 30_000 });

const runs = { numRuns: 40 };

beforeEach(() => {
  innerWidth = 1440;
});

function open() {
  cleanup();
  history.replaceState(null, '', location.pathname);
  render(<ViewerShell diagram={commerceApiLayout} theme="light" onToggleTheme={() => {}} />);
}

/** Focuses the nth thing on screen that takes focus and isn't typed in; the page itself is one of them. */
const focusOn = (n: number) => {
  const places = [document.body, ...document.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input[type="checkbox"], .sm-card, .sm-stage')];
  const place = places[n % places.length]!;
  act(() => (place === document.body ? (document.activeElement as HTMLElement).blur() : place.focus()));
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

describe('a search', () => {
  const step = fc.oneof(
    { weight: 3, arbitrary: fc.constant('search' as const) },
    { weight: 3, arbitrary: fc.record({ click: fc.constantFrom('Present', 'Hide the toolbar', 'Show the toolbar', 'End presentation', 'Filter by type', 'Focus on the canvas') }) },
    { weight: 2, arbitrary: fc.record({ key: fc.constantFrom('f', 'h', 'z', 'Escape'), at: fc.nat() }) },
  );

  it('dims the diagram only while its box is on screen', () =>
    fc.assert(
      fc.property(fc.array(step, { minLength: 2, maxLength: 8 }), (script) => {
        open();
        for (const s of script) {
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
          if (!searchBox()) expect(document.querySelectorAll('.sm-card[data-emphasis="dim"]')).toHaveLength(0);
        }
      }),
      runs,
    ));
});
