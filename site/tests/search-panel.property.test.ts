import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocsProvider } from '../components/docs/DocsNav';
import { SearchPalette } from '../components/docs/Search';
import { elements, mount } from './hooks';

vi.mock('react', async (original) => ({ ...(await original<object>()), ...(await import('./hooks')).hooks }));
const router = vi.hoisted(() => ({ opened: [] as string[] }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: (href: string) => router.opened.push(href) }) }));

class Place {
  constructor(public name: 'button' | 'other' | 'page' | 'field') {}
  focus = () => void (focused = this);
  closest = () => null;
}
const [button, other, page, field] = [new Place('button'), new Place('other'), new Place('page'), new Place('field')];
let focused = button;

const INDEX = ['Quick start', 'The viewer', 'The CLI'].map((title) => ({ title, context: `${title} · Docs`, href: `/docs/${title}`, kind: 'page', words: '', suggested: true }));

type Step =
  | { do: 'shortcut'; held: number }
  | { do: 'key'; key: string }
  /** The next frame alone; during a wait the index arrives and the panel's timers run too. */
  | { do: 'draw' }
  | { do: 'wait'; ms: number }
  | { do: 'type'; text: string }
  | { do: 'clickResult' | 'clickBackdrop' | 'moveFocus' };

const shortcut = fc.constantFrom(0, 0, 0, 0, 1, 5).map((held): Step => ({ do: 'shortcut', held }));
const key = fc.constantFrom('Enter', 'Escape', 'ArrowDown', 'ArrowUp').map((k): Step => ({ do: 'key', key: k }));
const pause = fc.constantFrom<Step[]>([], [], [], [{ do: 'draw' }], [{ do: 'wait', ms: 1 }], [{ do: 'wait', ms: 130 }], [{ do: 'wait', ms: 130 }]);
const type = fc.constantFrom('', 'the', 'nothing like it').map((text): Step => ({ do: 'type', text }));
const rest = fc.constantFrom('clickResult' as const, 'clickBackdrop' as const, 'moveFocus' as const).map((name): Step => ({ do: name }));
/** A key pressed twice, and the panel opened again before it has gone, are habits a mix of single steps seldom holds. */
const habit = fc.oneof(fc.tuple(shortcut), fc.tuple(key), fc.tuple(fc.oneof(type, rest)), key.map((k) => [k, k]), fc.tuple(key, shortcut, shortcut));
const sessions = fc
  .array(fc.tuple(habit, pause), { minLength: 1, maxLength: 7 })
  .chain((all) => fc.tuple(shortcut, fc.oneof(pause, fc.constant<Step[]>([{ do: 'draw' }]))).map(([open, then]) => [open, ...then, ...all.flat(2)]));

interface Seen {
  open: boolean;
  focus: Place['name'];
  /** results opened so far */
  opened: number;
  options: number;
  selected: unknown[];
  active: unknown;
}

/** What the panel shows after each step a reader takes, the first being the page as it loads. */
async function play(steps: Step[], reducedMotion: boolean): Promise<Seen[]> {
  let frames: (() => void)[] = [];
  let onKey: (e: object) => void = () => {};
  router.opened = [];
  focused = button;
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => frames.push(run));
  vi.stubGlobal('addEventListener', (type: string, run: typeof onKey) => type === 'keydown' && (onKey = run));

  let refs: { current: unknown }[] = [];
  const panel = mount(
    () => {
      const palette = elements(DocsProvider({ href: '/docs', children: null })).find((e) => e.type === SearchPalette)!;
      return SearchPalette(palette.props as unknown as Parameters<typeof SearchPalette>[0]);
    },
    (out) => {
      for (const ref of refs) ref.current = null;
      refs = elements(out).flatMap(({ type, props }) => {
        const ref = props.ref as { current: unknown } | undefined;
        if (ref) ref.current = type === 'input' ? field : { querySelector: () => null };
        return ref ?? [];
      });
      if (!out && focused === field) focused = page;
    },
  );
  const press = (key: string, more: object = {}) => {
    const input = elements(panel.out()).find((e) => e.type === 'input');
    const e = { key, target: focused, preventDefault: () => {}, ...more };
    panel.act(() => {
      if (input && focused === field) (input.props.onKeyDown as typeof onKey)(e);
      onKey(e);
    });
  };
  const click = (picks: (props: Record<string, unknown>) => boolean) => {
    const found = elements(panel.out()).find((e) => picks(e.props));
    if (found) panel.act(() => (found.props.onClick as typeof onKey)({ preventDefault: () => {} }));
  };
  const drawFrame = () => frames.splice(0).forEach((run) => run());
  const look = (): Seen => {
    const shown = elements(panel.out());
    const options = shown.filter((e) => e.props.role === 'option');
    return {
      open: shown.length > 0,
      focus: focused.name,
      opened: router.opened.length,
      options: options.length,
      selected: options.filter((e) => e.props['aria-selected']).map((e) => e.props.id),
      active: shown.find((e) => e.type === 'input')?.props['aria-activedescendant'],
    };
  };

  const seen = [look()];
  for (const s of steps) {
    if (s.do === 'shortcut') for (let i = 0; i <= s.held; i++) press('k', { metaKey: true, repeat: i > 0 });
    else if (s.do === 'key') press(s.key);
    else if (s.do === 'draw') drawFrame();
    else if (s.do === 'wait') {
      drawFrame();
      await vi.advanceTimersByTimeAsync(s.ms);
      panel.act(() => {});
    } else if (s.do === 'type') {
      const input = elements(panel.out()).find((e) => e.type === 'input');
      if (input) panel.act(() => (input.props.onChange as typeof onKey)({ target: { value: s.text } }));
    } else if (s.do === 'clickResult') click((p) => p.role === 'option');
    else if (s.do === 'clickBackdrop') click((p) => p.className === 'pal-bd');
    else if (!panel.out()) focused = other;
    seen.push(look());
  }
  panel.unmount();
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('HTMLElement', Place);
  vi.stubGlobal('document', {
    documentElement: { scrollHeight: 0 },
    getElementById: () => null,
    get activeElement() {
      return focused;
    },
  });
  vi.stubGlobal('location', { pathname: '/docs' });
  vi.stubGlobal('innerHeight', 900);
  vi.stubGlobal('scrollY', 0);
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('cancelAnimationFrame', () => {});
  vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => INDEX }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const asksToClose = (s: Step) => s.do === 'shortcut' || s.do === 'clickBackdrop' || s.do === 'clickResult' || (s.do === 'key' && (s.key === 'Escape' || s.key === 'Enter'));

interface Now {
  step: Step;
  /** what the reader sees before and after the step */
  from: Seen;
  to: Seen;
  /** what was there before the panel last opened, and every step since */
  before: Seen;
  since: Step[];
}

/** Checks every step of a random session. */
const always = (check: (now: Now) => void) =>
  fc.assert(
    fc.asyncProperty(sessions, fc.constantFrom(false, false, false, true), async (steps, reducedMotion) => {
      const seen = await play(steps, reducedMotion);
      let opening = 0;
      steps.forEach((s, at) => {
        const [from, to] = [seen[at]!, seen[at + 1]!];
        if (!from.open && to.open) opening = at;
        check({ step: s, from, to, before: seen[opening]!, since: steps.slice(opening + 1, at + 1) });
      });
    }),
    { numRuns: 600 },
  );

describe('the docs search', () => {
  it('opens or closes once for one press of its shortcut, however long that is held', () =>
    always(({ step: s, from, to }) => {
      if (s.do === 'shortcut') expect(to.open).toBe(!from.open);
    }));

  it('stays open until something asks it to close', () =>
    always(({ from, to, since }) => {
      if (from.open && !to.open) expect(since.some(asksToClose)).toBe(true);
    }));

  it('opens one result, however fast Enter is pressed again', () =>
    always(({ to, before }) => {
      expect(to.opened - before.opened).toBeLessThanOrEqual(1);
    }));

  it('puts the focus back where it was when it closes, or leaves it to the page of the result it opened', () =>
    always(({ from, to, before }) => {
      if (!from.open || to.open) return;
      if (to.opened === before.opened) expect(to.focus).toBe(before.focus);
      else if (from.focus === 'field') expect(to.focus).toBe('page');
    }));

  it('has one result selected whenever it lists any, and names it to screen readers', () =>
    always(({ to }) => {
      expect(to.selected).toEqual(to.options ? [to.active] : []);
      if (!to.options) expect(to.active).toBeUndefined();
    }));
});
