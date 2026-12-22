import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { beforeEach, expect, it, vi } from 'vitest';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { toScene } from '../canvas/scene';
import { ContentProvider, SceneProvider } from '../canvas/ViewportContext';
import { ExploreProvider } from '../explore/ExploreContext';
import { ExportMenu } from './ExportMenu';

const { jobs } = vi.hoisted(() => ({ jobs: [] as { resolve: (scale: number) => void; reject: (e: Error) => void }[] }));
vi.mock('./export', async (original) => {
  const job = () => new Promise((resolve, reject) => jobs.push({ resolve: (scale) => resolve({ blob: new Blob(), scale }), reject }));
  return { ...(await original<typeof import('./export')>()), exportPng: job, exportRaster: job, exportSvg: job, exportVideo: job, download: () => {}, canEncode: () => true, videoType: () => 'video/webm' };
});

beforeEach(() => void (jobs.length = 0));

const scene = toScene(commerceApiLayout);
const page = (
  <ExploreProvider draft={commerceApiLayout.draft} syncHash={false}>
    <ContentProvider value={scene.content}>
      <SceneProvider value={scene}>
        <button type="button" data-testid="elsewhere" />
        <ExportMenu />
      </SceneProvider>
    </ContentProvider>
  </ExploreProvider>
);

/** A real press: focus moves on mousedown unless prevented (Safari never focuses a button, it only drops focus). */
function press(el: HTMLElement, safari: boolean) {
  fireEvent.pointerDown(el);
  if (fireEvent.mouseDown(el)) act(() => (safari ? (document.activeElement as HTMLElement | null)?.blur() : el.focus()));
  if (!el.isConnected) return;
  fireEvent.mouseUp(el);
  fireEvent.click(el, { detail: 1 });
}

const menuKey = fc.record({ do: fc.constant('key' as const), key: fc.constantFrom('ArrowDown' as const, 'ArrowUp' as const, 'Home' as const, 'End' as const, 'Escape' as const) });
const choose = fc.record({ do: fc.constant('choose' as const), item: fc.nat(6) });
const plain = fc.record({ do: fc.constantFrom('button' as const, 'openByKey' as const, 'outside' as const, 'tabAway' as const, 'finish' as const, 'fail' as const) });
type Step = { do: 'button' | 'openByKey' | 'outside' | 'tabAway' | 'finish' | 'fail' } | { do: 'key'; key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End' | 'Escape' } | { do: 'choose'; item: number };
/** Steps on their own seldom get as far as leaving an open menu or ending an export, so most come as a whole visit. */
const visit = fc
  .tuple(
    fc.constantFrom<Step>({ do: 'button' }, { do: 'openByKey' }),
    fc.array(menuKey, { maxLength: 4 }),
    fc.oneof(fc.constantFrom<Step[]>([], [{ do: 'outside' }], [{ do: 'tabAway' }], [{ do: 'button' }]), fc.tuple(choose, fc.constantFrom<Step>({ do: 'finish' }, { do: 'fail' }, { do: 'tabAway' }))),
  )
  .map(([open, keys, leave]): Step[] => [open, ...keys, ...leave]);
const steps = fc.array(fc.oneof({ weight: 3, arbitrary: visit }, { weight: 2, arbitrary: fc.oneof(plain, menuKey, choose).map((s): Step[] => [s]) }), { minLength: 2, maxLength: 7 }).map((list) => list.flat());

it('the menu, the busy button and a failure’s message are never on screen together, and each export says how it ended', () =>
  fc.assert(
    fc.property(steps, fc.boolean(), fc.constantFrom(0.5, 1, 2), async (list, safari, scale) => {
      cleanup();
      jobs.length = 0;
      const { container, getByTestId, queryByRole, unmount } = render(page);
      const button = container.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
      const menu = () => queryByRole('menu');
      const items = () => [...container.querySelectorAll<HTMLElement>('[role="menuitem"]')];
      const status = () => container.querySelector('[role="status"]')!.textContent;
      const message = () => container.querySelector('p');
      let focused = 0;

      for (const s of list) {
        const [open, busy] = [!!menu(), button.disabled];
        if (s.do === 'button') {
          press(button, safari);
          expect(!!menu()).toBe(!open && !busy);
          if (open) expect(document.activeElement).toBe(button);
        } else if (s.do === 'openByKey' && !open && !busy) fireEvent.keyDown(button, { key: 'ArrowDown' });
        else if (s.do === 'outside') fireEvent.pointerDown(document.body);
        else if (s.do === 'tabAway') act(() => getByTestId('elsewhere').focus());
        else if (s.do === 'key' && open) {
          const n = items().length;
          fireEvent.keyDown(document.activeElement!, { key: s.key });
          if (s.key === 'Escape') expect(document.activeElement).toBe(button);
          else {
            focused = { ArrowDown: (focused + 1) % n, ArrowUp: (focused - 1 + n) % n, Home: 0, End: n - 1 }[s.key]!;
            expect(document.activeElement).toBe(items()[focused]);
          }
        } else if (s.do === 'choose' && open) {
          const before = jobs.length;
          const chosen = items().filter((i) => !/Copy/.test(i.textContent!))[s.item % (items().length - 1)]!;
          press(chosen, safari);
          await act(async () => {});
          expect(jobs).toHaveLength(before + 1);
          expect(button).toBeDisabled();
          expect(menu()).toBeNull();
        } else if ((s.do === 'finish' || s.do === 'fail') && busy) {
          const job = jobs.at(-1)!;
          const focus = document.activeElement;
          await act(async () => (s.do === 'fail' ? job.reject(new Error('no luck')) : job.resolve(scale)));
          expect(button).toBeEnabled();
          expect(status()).toMatch(s.do === 'fail' ? /^Export failed: no luck$/ : /^Saved /);
          expect(message()?.textContent).toBe(s.do === 'fail' ? status()! : undefined);
          expect(document.activeElement).toBe(focus === document.body ? button : focus);
        }
        if (!open && menu()) focused = 0;
        if (menu() && !open) expect(document.activeElement).toBe(items()[0]);

        expect([!!menu(), button.disabled, !!message()].filter(Boolean).length).toBeLessThanOrEqual(1);
        expect(button).toHaveAttribute('aria-expanded', `${!!menu()}`);
        if (button.disabled) expect(status()).toMatch(/…$/);
        if (['outside', 'tabAway'].includes(s.do)) expect(menu()).toBeNull();
      }
      unmount();
    }),
    { numRuns: 60 },
  ));

it('an image saved smaller than asked says the size it really is', () =>
  fc.assert(
    fc.property(fc.constantFrom(0, 1), fc.double({ min: 0.05, max: 2, noNaN: true }), async (item, scale) => {
      jobs.length = 0;
      const { container, unmount } = render(page);
      press(container.querySelector<HTMLElement>('[aria-haspopup="menu"]')!, false);
      const asked = item + 1;
      const got = Math.min(asked, scale);
      press(container.querySelectorAll<HTMLElement>('[role="menuitem"]')[item]!, false);
      await act(async () => jobs[0]!.resolve(got));
      const said = container.querySelector('[role="status"]')!.textContent!;
      expect(said).toBe(got < asked ? `Saved PNG ${asked}× at ${got.toFixed(2)}× (browser canvas limit)` : `Saved PNG ${asked}×`);
      unmount();
    }),
    { numRuns: 30 },
  ));

it('the menu grows from the button under a pointer, and is simply there for the keyboard', () =>
  fc.assert(
    fc.property(fc.array(fc.constantFrom('press', 'ArrowDown', 'Enter'), { minLength: 1, maxLength: 5 }), (openings) => {
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
      const animate = vi.fn(() => ({ cancel() {}, finished: new Promise(() => {}) }));
      Object.assign(Element.prototype, { animate });
      const { container, unmount } = render(page);
      const button = container.querySelector<HTMLElement>('[aria-haspopup="menu"]')!;
      for (const how of openings) {
        animate.mockClear();
        if (how === 'press') press(button, false);
        else if (how === 'Enter') fireEvent.click(button, { detail: 0 });
        else fireEvent.keyDown(button, { key: how });
        expect(container.querySelector('[role="menu"]')).not.toBeNull();
        expect(animate).toHaveBeenCalledTimes(how === 'press' ? 1 : 0);
        fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      }
      unmount();
      Reflect.deleteProperty(Element.prototype, 'animate');
      vi.unstubAllGlobals();
    }),
    { numRuns: 30 },
  ));
