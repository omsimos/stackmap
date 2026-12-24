import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { drafts } from '../explore/draft.arbitrary';
import { ExploreProvider, useExplore, type Explore } from '../explore/ExploreContext';
import { PresentBar } from './Presentation';

vi.setConfig({ testTimeout: 20_000 });

const runs = { numRuns: 60 };
const STEP_KEYS = ['ArrowRight', 'ArrowLeft', 'PageDown', 'PageUp', ' ', 'Home', 'End'] as const;

function present(draft: DiagramDraft) {
  cleanup();
  let latest!: Explore;
  function Probe() {
    latest = useExplore();
    return null;
  }
  const onExit = vi.fn();
  render(
    <ExploreProvider draft={draft} syncHash={false}>
      <Probe />
      <PresentBar onExit={onExit} />
    </ExploreProvider>,
  );
  const ids = [null, ...draft.views!.map((v) => v.id)];
  return { ids, onExit, at: () => ids.indexOf(latest.state.view), show: (id: string | null) => act(() => latest.dispatch({ type: 'view', id })) };
}
const button = (name: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);

describe('a presentation', () => {
  it('steps through the overview and every view in order, stopping at each end', () =>
    fc.assert(
      fc.property(drafts, fc.array(fc.oneof(fc.constantFrom(...STEP_KEYS), fc.constantFrom('Previous step', 'Next step')), { maxLength: 12 }), (draft, script) => {
        const { ids, at, onExit } = present(draft);
        const last = ids.length - 1;
        let expected = 0;
        for (const step of script) {
          const pressed = button(step);
          if (step.endsWith('step')) pressed && fireEvent.click(pressed);
          else fireEvent.keyDown(document.body, { key: step });
          const to = { ArrowRight: 1, PageDown: 1, ' ': 1, 'Next step': 1, ArrowLeft: -1, PageUp: -1, 'Previous step': -1, Home: -last, End: last }[step];
          expected = Math.min(last, Math.max(0, expected + to));
          expect(at()).toBe(expected);
          expect(document.querySelector('[role="group"]')).toHaveTextContent(`${expected + 1} / ${ids.length}`);
          expect(button('Previous step')?.disabled).toBe(last ? expected === 0 : undefined);
          expect(button('Next step')?.disabled).toBe(last ? expected === last : undefined);
        }
        expect(onExit).not.toHaveBeenCalled();
      }),
      runs,
    ));

  it('leaves every chord to the browser', () =>
    fc.assert(
      fc.property(
        drafts,
        fc.nat(),
        fc.constantFrom(...STEP_KEYS, 'Escape'),
        fc.record({ metaKey: fc.boolean(), ctrlKey: fc.boolean(), altKey: fc.boolean() }).filter((m) => m.metaKey || m.ctrlKey || m.altKey),
        (draft, start, key, held) => {
          const { ids, at, show, onExit } = present(draft);
          show(ids[start % ids.length]!);
          const before = at();
          expect(fireEvent.keyDown(document.body, { key, ...held })).toBe(true);
          expect(at()).toBe(before);
          expect(onExit).not.toHaveBeenCalled();
        },
      ),
      runs,
    ));

  it('lets Space and Enter press the focused button instead of stepping', () =>
    fc.assert(
      fc.property(drafts, fc.nat(), fc.nat(), fc.constantFrom(' ', 'Enter'), (draft, start, which, key) => {
        const { ids, at, show } = present(draft);
        show(ids[start % ids.length]!);
        const before = at();
        const buttons = [...document.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
        expect(fireEvent.keyDown(buttons[which % buttons.length]!, { key })).toBe(true);
        expect(at()).toBe(before);
      }),
      runs,
    ));
});
