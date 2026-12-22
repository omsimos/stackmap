import { act, cleanup, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiagramDraft, LaidOutDiagram } from '@stackmap/core';
import { schemaId } from '../explore/draft.arbitrary';
import { LIVE_ELEMENT_ID } from '../live';
import type * as Motion from '../motion/motion';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { HELD, isHeld } from './keys.arbitrary';
import { ViewerShell } from './ViewerShell';

vi.setConfig({ testTimeout: 20_000 });

const seen = vi.hoisted(() => ({ stages: [] as string[], chromeEntrances: 0 }));
vi.mock('../canvas/DiagramCanvas', () => ({
  DiagramCanvas: ({ stage, chrome, children }: { stage: string; chrome: boolean; children: ReactNode }) => {
    seen.stages.push(stage);
    return chrome ? children : null;
  },
}));
vi.mock('./ExportMenu', () => ({ ExportMenu: () => null }));
vi.mock('../motion/motion', async (original) => {
  const real = await original<typeof Motion>();
  const revealChrome: typeof real.revealChrome = (panels) => {
    seen.chromeEntrances++;
    return real.revealChrome(panels);
  };
  return { ...real, revealChrome };
});

const { draft: sample } = commerceApiLayout;
const ids = sample.nodes.map((n) => n.id);
const runs = { numRuns: 40 };

beforeEach(() => {
  innerWidth = 1440;
});
afterEach(() => vi.restoreAllMocks());

const withDraft = (change: Partial<DiagramDraft>): LaidOutDiagram => ({ ...commerceApiLayout, draft: { ...sample, ...change } });
const cutTo = (nodes: number, edges: number) =>
  withDraft({ nodes: sample.nodes.slice(0, nodes), edges: sample.edges.filter((e) => ids.indexOf(e.from) < nodes && ids.indexOf(e.to) < nodes).slice(0, edges), views: undefined });

function open(diagram: LaidOutDiagram = commerceApiLayout) {
  cleanup();
  history.replaceState(null, '', location.pathname);
  return render(<ViewerShell diagram={diagram} theme="light" onToggleTheme={() => {}} />);
}
const press = (key: string, target: Element = document.body) => fireEvent.keyDown(target, { key });

describe('the header', () => {
  it('counts nodes and connections, with the singular for exactly one', () => {
    for (let nodes = 1; nodes <= ids.length; nodes++) {
      for (let most = 0; most <= sample.edges.length; most++) {
        const diagram = cutTo(nodes, most);
        const edges = diagram.draft.edges.length;
        const header = open(diagram).container.querySelector('header')!;
        expect(header.lastElementChild!.textContent).toBe(`${nodes} node${nodes === 1 ? '' : 's'} · ${edges} connection${edges === 1 ? '' : 's'}`);
      }
    }
  });

  it('moves the selected tab, the shown view and focus together, whatever the author calls a view', () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    return fc.assert(
      fc.property(
        fc.uniqueArray(fc.oneof(schemaId, fc.constant('overview')), { maxLength: 4 }),
        fc.array(fc.constantFrom('ArrowRight', 'ArrowLeft', 'Home', 'End'), { maxLength: 8 }),
        (names, keys) => {
          warned.mockClear();
          open(withDraft({ views: names.map((id) => ({ id, label: `View ${id}`, nodes: [ids[0]!] })) }));
          expect(warned.mock.calls).toEqual([]);
          const tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
          expect(new Set(tabs.map((t) => t.id)).size).toBe(names.length + 1);
          let at = 0;
          tabs[0]!.focus();
          for (const k of keys) {
            press(k, document.activeElement!);
            at = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[k];
            expect(tabs[at]).toHaveFocus();
            expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(tabs.map((_, i) => String(i === at)));
            expect(tabs.map((t) => t.tabIndex)).toEqual(tabs.map((_, i) => (i === at ? 0 : -1)));
            expect(location.hash).toBe(at ? `#view=${names[at - 1]}` : '');
          }
        },
      ),
      runs,
    );
  });
});

describe('full screen', () => {
  let current: Element | null = null;
  /** What the browser has been asked to show and has not got to yet; null asks it to leave full screen. */
  let inFlight: (Element | null)[] = [];
  const change = (to: Element | null) => {
    // Full screen ends once, whoever asked: Chromium answers every request to leave with it.
    if (!to) inFlight = inFlight.filter(Boolean);
    if (current === to) return;
    current = to;
    document.dispatchEvent(new Event('fullscreenchange'));
  };
  const land = () => act(() => void (inFlight.length && change(inFlight.shift()!)));
  const presenting = () => !!document.querySelector('[role="group"][aria-label="Presentation"]');

  beforeEach(() => {
    current = null;
    inFlight = [];
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => current });
    document.exitFullscreen = () => (current ? Promise.resolve(void inFlight.push(null)) : Promise.reject(new TypeError('Document not active')));
  });
  afterEach(() => {
    Reflect.deleteProperty(document, 'fullscreenElement');
    Reflect.deleteProperty(document, 'exitFullscreen');
    Reflect.deleteProperty(Element.prototype, 'requestFullscreen');
  });

  // F and its landing repeated, so that quick presses and late answers are common.
  const step = fc.constantFrom('f' as const, 'f' as const, 'f' as const, 'land' as const, 'land' as const, 'z' as const, 'z' as const, 'h' as const, 'leave' as const);
  const script = fc.array(step, { minLength: 3, maxLength: 10 });
  const mostlyGranted = fc.constantFrom(true, true, true, false);
  const play = (steps: ('f' | 'z' | 'h' | 'land' | 'leave')[], granted: boolean, after: (step: (typeof steps)[number]) => void, before: typeof after = () => {}) => {
    current = null;
    inFlight = [];
    Element.prototype.requestFullscreen = function () {
      if (!granted) return Promise.reject(new TypeError('not allowed'));
      // Like Chromium: asking again while still full screen does nothing, even with a request to leave on its way.
      if (current !== this) inFlight.push(this);
      return Promise.resolve();
    };
    open();
    seen.stages.length = 0;
    for (const step of steps) {
      before(step);
      if (step === 'land') land();
      else if (step === 'leave') act(() => change(null));
      else press(step);
      after(step);
    }
  };

  it('never outlives the presentation once the browser has caught up', () =>
    fc.assert(
      fc.property(script, mostlyGranted, (steps, granted) => {
        const holds = () => {
          if (current && !inFlight.length) expect(presenting()).toBe(true);
        };
        play(steps, granted, holds);
        while (inFlight.length) land();
        holds();
      }),
      runs,
    ));

  it('presents exactly when the last F, or leaving full screen since, says so', () =>
    fc.assert(
      fc.property(script, mostlyGranted, (steps, granted) => {
        let asked = false;
        const holds = () => inFlight.length || expect(presenting()).toBe(asked);
        play(steps, granted, holds, (step) => {
          if (step === 'f') asked = !presenting();
          // Leaving while the viewer's own request to leave is on its way can only look like that request landing.
          if (step === 'leave' && current && !inFlight.includes(null)) asked = false;
        });
        while (inFlight.length) land();
        holds();
      }),
      { numRuns: 100 },
    ));

  it('refits the diagram each time the stage gets another size: focus on or off, full screen landed or left', () =>
    fc.assert(
      fc.property(script, mostlyGranted, (steps, granted) => {
        const sizes = new Map<string, string>();
        play(steps, granted, () => {
          const size = `${!!document.querySelector('[data-focused]')} ${!!current}`;
          const stage = seen.stages.at(-1) ?? '';
          expect(sizes.get(size) ?? stage).toBe(stage);
          sizes.set(size, stage);
        });
        expect(new Set(sizes.values()).size).toBe(sizes.size);
      }),
      runs,
    ));
});

describe('F, Z and H', () => {
  const shown = () => ({
    presenting: !!document.querySelector('[data-presenting]'),
    focused: !!document.querySelector('[data-focused]'),
    folded: !!document.querySelector('button[aria-label^="Show the toolbar"]'),
  });

  it.each(['f', 'F', 'z', 'Z', 'h', 'H'])('%s acts once per press, and leaves a chord, a held key, a text field and an open menu alone', (key) => {
    const { baseElement } = open();
    const page = document.createElement('div');
    page.innerHTML = '<button data-at="button"></button><input data-at="input"><input type="checkbox" data-at="checkbox"><textarea data-at="textarea"></textarea><div role="menu"><button data-at="menu"></button></div>';
    baseElement.firstElementChild!.append(page);
    const toggled = ({ f: 'presenting', z: 'focused', h: 'folded' } as const)[key.toLowerCase() as 'f' | 'z' | 'h'];
    for (const held of HELD) {
      for (const place of ['page', 'button', 'checkbox', 'input', 'textarea', 'menu']) {
        const before = shown();
        const untouched = fireEvent.keyDown(page.querySelector(`[data-at="${place}"]`) ?? document.body, { key, ...held });
        const ignored = isHeld(held) || ['input', 'textarea', 'menu'].includes(place);
        expect({ held, place, untouched, shown: shown() }).toEqual({ held, place, untouched: ignored, shown: ignored ? before : { ...before, [toggled]: !before[toggled] } });
      }
    }
  });
});

describe('a live reload', () => {
  afterEach(() => {
    document.getElementById(LIVE_ELEMENT_ID)?.remove();
    sessionStorage.clear();
  });

  it('keeps the chrome still; any other opening brings it in once', () =>
    fc.assert(
      fc.property(fc.boolean(), fc.option(fc.array(schemaId)), (live, shown) => {
        document.getElementById(LIVE_ELEMENT_ID)?.remove();
        sessionStorage.clear();
        if (live) {
          const block = document.createElement('script');
          block.type = 'application/json';
          block.id = LIVE_ELEMENT_ID;
          block.textContent = '{"events":"/events","build":"b"}';
          document.body.append(block);
        }
        if (shown) sessionStorage.setItem('stackmap:shown', JSON.stringify(shown));
        seen.chromeEntrances = 0;
        open();
        expect(seen.chromeEntrances).toBe(live && shown ? 0 : 1);
      }),
      runs,
    ));
});
