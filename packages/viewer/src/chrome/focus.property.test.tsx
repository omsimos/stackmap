import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { ViewerShell } from './ViewerShell';

vi.setConfig({ testTimeout: 20_000 });

const anyCard = fc.constantFrom(...commerceApiLayout.draft.nodes.map((n) => n.id));
const card = (id: string) => document.querySelector<HTMLElement>(`.sm-card[data-card-id="${id}"]`)!;
const runs = { numRuns: 15 };

beforeEach(() => {
  innerWidth = 1440;
});

function open() {
  cleanup();
  history.replaceState(null, '', location.pathname);
  render(<ViewerShell diagram={commerceApiLayout} theme="light" onToggleTheme={() => {}} />);
}

describe('focus lands on the card', () => {
  it('whose selection is cleared from the inspector', () =>
    fc.assert(
      fc.property(anyCard, (id) => {
        open();
        fireEvent.click(card(id));
        fireEvent.click(document.querySelector('button[aria-label^="Clear selection"]')!);
        expect(card(id)).toHaveFocus();
        expect(location.hash).toBe('');
      }),
      runs,
    ));

  it('that was chosen from search, where Escape clears it again', () =>
    fc.assert(
      fc.property(anyCard, fc.boolean(), async (id, byPointer) => {
        open();
        fireEvent.keyDown(document.body, { key: '/' });
        const box = document.querySelector('[role="combobox"]')!;
        fireEvent.change(box, { target: { value: id } });
        const option = document.getElementById(`sm-result-${id}`)!;
        fireEvent.mouseEnter(option);
        if (byPointer) fireEvent.click(option);
        else fireEvent.keyDown(box, { key: 'Enter' });
        await act(() => new Promise((done) => requestAnimationFrame(() => done(undefined))));
        expect(card(id)).toHaveFocus();
        expect(location.hash).toBe(`#node=${id}`);
        fireEvent.keyDown(card(id), { key: 'Escape' });
        expect(location.hash).toBe('');
      }),
      runs,
    ));
});
