import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toggleTheme } from '../components/site/theme';
import { SETTLED_SCRIPT, THEME_KEY, THEME_SCRIPT } from './theme';

type Store = Map<string, string> | 'refused';

/** A page opened with the browser's storage and the system's theme; its head script has run. */
function open(store: Store, system: 'light' | 'dark') {
  const classes = new Set<string>();
  const root = { dataset: {} as Record<string, string>, classList: { add: (c: string) => void classes.add(c) } };
  const refuse = () => {
    throw new Error('storage is off');
  };
  vi.stubGlobal('document', { documentElement: root });
  vi.stubGlobal('localStorage', store === 'refused' ? { getItem: refuse, setItem: refuse } : { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) });
  vi.stubGlobal('matchMedia', () => ({ matches: system === 'dark' }));
  new Function(THEME_SCRIPT)();
  return { classes, shown: () => root.dataset.theme ?? system };
}

const system = fc.constantFrom('light' as const, 'dark' as const);
const stored = fc.oneof(fc.constant(null), fc.constantFrom('light', 'dark', 'Dark', ''), fc.string());
const storeWith = (value: string | null): Store => new Map(value === null ? [] : [[THEME_KEY, value]]);

afterEach(() => vi.unstubAllGlobals());

describe('the theme', () => {
  it('is the stored choice when it is a theme, and the system’s for anything else', async () => {
    await fc.assert(
      fc.property(stored, system, (value, sys) => {
        expect(open(storeWith(value), sys).shown()).toBe(value === 'light' || value === 'dark' ? value : sys);
      }),
    );
  });

  it('flips with every press and is the same after a reload, whatever the system says by then', async () => {
    await fc.assert(
      fc.property(stored, system, system, fc.integer({ min: 1, max: 5 }), (value, sys, later, presses) => {
        const store = storeWith(value);
        const page = open(store, sys);
        for (let i = 0; i < presses; i++) {
          const before = page.shown();
          toggleTheme();
          expect(page.shown()).not.toBe(before);
        }
        const shown = page.shown();
        expect(open(store, later).shown()).toBe(shown);
      }),
    );
  });

  it('still opens and flips where storage is refused, and marks that script runs', async () => {
    await fc.assert(
      fc.property(system, (sys) => {
        const page = open('refused', sys);
        expect([...page.classes]).toEqual(['js']);
        toggleTheme();
        expect(page.shown()).not.toBe(sys);
      }),
    );
  });
});

describe('the settled mark, which turns gliding scrolls on', () => {
  it('comes only once the page has loaded and drawn a frame after that', async () => {
    await fc.assert(
      fc.property(fc.array(fc.constantFrom('frame', 'load'), { maxLength: 8 }), (events) => {
        const page = open(new Map(), 'light');
        const listeners: (() => void)[] = [];
        let frames: (() => void)[] = [];
        vi.stubGlobal('addEventListener', (type: string, fn: () => void) => type === 'load' && listeners.push(fn));
        vi.stubGlobal('requestAnimationFrame', (fn: () => void) => frames.push(fn));
        new Function(SETTLED_SCRIPT)();
        events.forEach((event, i) => {
          if (event === 'load') listeners.splice(0).forEach((fn) => fn());
          else frames.splice(0).forEach((fn) => fn());
          const loaded = events.indexOf('load');
          expect(page.classes.has('settled')).toBe(loaded >= 0 && events.slice(loaded, i + 1).includes('frame'));
        });
      }),
    );
  });
});
