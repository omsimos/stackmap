import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { How } from '../components/landing/How';
import { Reveals } from '../components/landing/Reveals';

type Trigger = { onUpdate?: (s: { progress: number }) => void };
type Element = { offsetHeight: number; style: Record<string, string>; getBoundingClientRect: () => { top: number } };

const page = vi.hoisted(() => ({
  progress: 0,
  trigger: undefined as Trigger | undefined,
  media: [] as string[],
  revealing: [] as Element[],
  hidden: [] as Element[],
  revealed: [] as Element[],
  refs: [] as unknown[],
  state: [] as { value: unknown }[],
  effects: [] as (() => void)[],
}));

vi.mock('@/lib/motion', () => ({
  gsap: {
    matchMedia: () => ({ add: (query: string, run: () => void) => (page.media.push(query), run()), revert: () => {} }),
    utils: { toArray: () => page.revealing },
    set: (els: Element[]) => page.hidden.push(...els),
    to: () => {},
  },
  ScrollTrigger: {
    create: (t: Trigger) => ((page.trigger = t), { progress: page.progress, kill: () => {} }),
    batch: (els: Element[]) => page.revealed.push(...els),
  },
}));

// The two components' effects run once, as on arrival, against the elements the test lays out.
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useEffect: (fn: () => void) => void page.effects.push(fn),
  useRef: (value: unknown) => ({ current: page.refs.length ? page.refs.shift() : value }),
  useState: (value: unknown) => {
    const cell = { value };
    page.state.push(cell);
    return [value, (v: unknown) => void (cell.value = typeof v === 'function' ? v(cell.value) : v)];
  },
}));

const el = (top = 0, offsetHeight = 0): Element => ({ offsetHeight, style: {}, getBoundingClientRect: () => ({ top }) });

beforeEach(() => {
  Object.assign(page, { progress: 0, trigger: undefined, media: [], revealing: [], hidden: [], revealed: [], refs: [], state: [], effects: [] });
});

describe('content that rises into view', () => {
  it('stays as painted when it is on screen, and is never hidden without being set to rise', async () => {
    await fc.assert(
      fc.property(fc.array(fc.integer({ min: -3000, max: 6000 }), { maxLength: 12 }), fc.integer({ min: 320, max: 1600 }), (tops, screen) => {
        Object.assign(page, { revealing: tops.map((top) => el(top)), hidden: [], revealed: [], effects: [] });
        vi.stubGlobal('innerHeight', screen);
        Reveals();
        page.effects.forEach((run) => run());
        vi.unstubAllGlobals();
        const topOf = (e: Element) => e.getBoundingClientRect().top;
        // The last tenth of the screen counts as below it: that is where a rise starts.
        expect(page.hidden.filter((e) => topOf(e) <= screen * 0.9)).toEqual([]);
        expect(page.revealing.filter((e) => topOf(e) > screen && !page.hidden.includes(e))).toEqual([]);
        expect(page.revealed).toEqual(page.hidden);
      }),
    );
  });
});

describe('the pinned walkthrough', () => {
  const props = { demo: { draft: { title: 'x', kind: 'architecture', nodes: [], edges: [] } }, receipt: { file: '', sha256: '', bytes: 0 }, repair: { broken: [], clean: [] }, ask: '' };

  /** Arrives with the page already scrolled `progress` of the way through the runway. */
  function arrive(progress: number) {
    const fill = el();
    Object.assign(page, { progress, media: [], state: [], effects: [], refs: [el(0, 2000), el(0, 700), fill, 0, 0] });
    vi.stubGlobal('innerHeight', 900);
    How(props as unknown as Parameters<typeof How>[0]);
    page.effects[0]!();
    vi.unstubAllGlobals();
    return { rail: () => Number(/scaleX\((.*)\)/.exec(fill.style.transform ?? '')?.[1] ?? 1), step: () => page.state[1]!.value as number };
  }

  it('keeps its rail and its step together, from arrival and at every scroll', async () => {
    const progress = fc.integer({ min: 0, max: 1000 }).map((n) => n / 1000);
    await fc.assert(
      fc.property(progress, fc.array(progress, { maxLength: 4 }), (arrival, scrolls) => {
        const how = arrive(arrival);
        const agree = () => {
          expect(how.step()).toBeLessThanOrEqual(3);
          expect(how.rail()).toBeGreaterThanOrEqual(how.step() / 4);
          expect(how.rail()).toBeLessThanOrEqual((how.step() + 1) / 4);
        };
        agree();
        for (const p of scrolls) {
          page.trigger!.onUpdate!({ progress: p });
          agree();
        }
      }),
    );
  });

  it('pins on exactly the screens the stylesheet keeps a runway for, before any script runs', () => {
    arrive(0);
    const css = readFileSync(new URL('../components/landing/landing.css', import.meta.url), 'utf8');
    const runway = /@media ([^{]+) \{\s*\.js \.how-pin::after \{[^}]*height: \d+vh;/.exec(css);
    expect(page.media).toEqual([runway?.[1]]);
  });
});
