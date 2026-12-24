import { act, fireEvent, render } from '@testing-library/react';
import * as fc from 'fast-check';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Point, Rect } from '@stackmap/core';
import { readStoredViewport, storeViewport } from '../live';
import { contentRect, int, maybe, stageSize } from './diagram.arbitrary';
import { useZoom, type ViewportApi } from './useZoom';
import { CHROME_INSET, fitTransform, MAX_ZOOM, MIN_ZOOM, openingTransform, type Size, type Transform } from './viewport';

// d3-timer binds the clock and requestAnimationFrame as it loads.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] });
});

const MARGIN = 24;
const SETTLE = 400;

let resized: (() => void)[] = [];
beforeEach(() => {
  resized = [];
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(notify: () => void) {
        resized.push(notify);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

function mount(content: Rect, size: Size) {
  const at = { ...size };
  let api: ViewportApi;
  function Stage() {
    const ref = useRef<HTMLDivElement | null>(null);
    api = useZoom(ref, content);
    return (
      <div
        data-testid="stage"
        ref={(el) => {
          ref.current = el;
          if (el) Object.defineProperties(el, { clientWidth: { configurable: true, get: () => at.width }, clientHeight: { configurable: true, get: () => at.height } });
        }}
      />
    );
  }
  const view = render(<Stage />);
  const stage = view.getByTestId('stage');
  return {
    stage,
    unmount: view.unmount,
    camera: () => api.transform,
    do: (move: (c: ViewportApi) => void) => act(() => move(api)),
    wheel: (deltaY: number, p: Point) => void fireEvent.wheel(stage, { deltaY, clientX: p.x, clientY: p.y }),
    // d3 listens on `event.view`, which jsdom can't be given here.
    mouse: (type: 'mousedown' | 'mousemove' | 'mouseup', p: Point) =>
      void fireEvent(stage, Object.defineProperty(new MouseEvent(type, { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y }), 'view', { value: window })),
    resize(next: Size) {
      Object.assign(at, next);
      act(() => resized.forEach((notify) => notify()));
    },
  };
}
type Mounted = ReturnType<typeof mount>;
function drag(m: Mounted, p: Point, dx: number, dy: number) {
  const to = { x: p.x + dx, y: p.y + dy };
  m.mouse('mousedown', p);
  if (dx || dy) m.mouse('mousemove', to);
  m.mouse('mouseup', to);
}

function withStage(content: Rect, size: Size, body: (m: Mounted) => void) {
  const m = mount(content, size);
  try {
    body(m);
  } finally {
    m.unmount();
  }
}

const cardRect = fc.record({ x: int(-300, 3000), y: int(-300, 3000), width: fc.constantFrom(176, 280), height: int(60, 340) });
const point = fc.record({ x: int(-300, 3000), y: int(-300, 3000) });
const step = int(-300, 300);

interface Move {
  run(c: ViewportApi): void;
  [fc.toStringMethod](): string;
}
const move = (name: string, run: Move['run']): Move => ({ run, [fc.toStringMethod]: () => name });
const heading: fc.Arbitrary<Move> = fc.oneof(
  fc.tuple(step, step, fc.boolean()).map(([dx, dy, instant]) => move(`panBy(${dx}, ${dy}, ${instant})`, (c) => c.panBy(dx, dy, { instant }))),
  fc.tuple(point, fc.boolean()).map(([p, instant]) => move(`centerOn(${p.x}, ${p.y}, ${instant})`, (c) => c.centerOn(p, { instant }))),
  cardRect.map((r) => move(`fitRect(${JSON.stringify(r)})`, (c) => c.fitRect(r))),
  cardRect.map((r) => move(`ensureVisible(${JSON.stringify(r)})`, (c) => c.ensureVisible(r))),
  fc.constant(move('fit()', (c) => c.fit())),
);
const zoomPress = fc.constantFrom(
  move('zoomIn()', (c) => c.zoomIn()),
  move('zoomOut()', (c) => c.zoomOut()),
);

const near = (a: Transform, b: Transform) => {
  expect(a.k).toBeCloseTo(b.k, 6);
  expect(a.x).toBeCloseTo(b.x, 4);
  expect(a.y).toBeCloseTo(b.y, 4);
};
const onStage = (t: Transform, r: Rect) => ({ left: r.x * t.k + t.x, top: r.y * t.k + t.y, right: (r.x + r.width) * t.k + t.x, bottom: (r.y + r.height) * t.k + t.y });
const fitsWithMargin = (t: Transform, r: Rect, s: Size) =>
  r.width * t.k + 2 * MARGIN <= s.width && r.height * t.k + 2 * MARGIN <= s.height - CHROME_INSET.top - CHROME_INSET.bottom;
const EPS = 1e-6;

describe('camera moves', () => {
  it('moves made while the camera is still moving end where the same moves would one at a time', async () => {
    const wheelAtRest = fc.tuple(int(-200, 200), point).map(([d, p]) => (m: Mounted) => {
      wait(SETTLE);
      m.wheel(d, p);
    });
    const asked = fc.oneof(
      { weight: 3, arbitrary: heading.map((h) => (m: Mounted) => m.do(h.run)) },
      { weight: 3, arbitrary: zoomPress.map((z) => (m: Mounted) => m.do(z.run)) },
      { weight: 1, arbitrary: wheelAtRest },
    );
    await fc.assert(
      fc.property(contentRect, stageSize, fc.array(fc.tuple(asked, int(0, 160)), { minLength: 2, maxLength: 8 }), fc.boolean(), (content, size, moves, held) => {
        const ends = [(gap: number) => gap, () => SETTLE].map((gap) => {
          let end!: Transform;
          withStage(content, size, (m) => {
            if (held) m.mouse('mousedown', { x: 5, y: 5 });
            for (const [ask, ms] of moves) {
              ask(m);
              wait(gap(ms));
            }
            wait(SETTLE);
            if (held) m.mouse('mouseup', { x: 5, y: 5 });
            end = m.camera();
          });
          return end;
        });
        near(ends[0]!, ends[1]!);
      }),
      { numRuns: 60 },
    );
  });

  it('a wheel, a press or a drag that cuts a move short is where the next move starts', async () => {
    const cut = fc.oneof(
      fc.array(fc.tuple(int(-200, 200).filter((d) => d !== 0), point), { minLength: 1, maxLength: 3 }).map((ticks) => (m: Mounted) => {
        const { k } = m.camera();
        for (const [d, p] of ticks) m.wheel(d, p);
        // At the end of the zoom range the wheel does nothing, and cuts nothing short.
        fc.pre(m.camera().k !== k);
      }),
      fc.tuple(point, step, step).map(([p, dx, dy]) => (m: Mounted) => drag(m, p, dx, dy)),
      point.map((p) => (m: Mounted) => drag(m, p, 0, 0)),
    );
    await fc.assert(
      fc.property(contentRect, stageSize, maybe(int(-200, 200)), heading, int(0, 149), cut, step, step, (content, size, scrolled, first, ms, interrupt, dx, dy) => {
        withStage(content, size, (m) => {
          if (scrolled) m.wheel(scrolled, { x: 5, y: 5 });
          m.do(first.run);
          wait(ms);
          interrupt(m);
          const from = m.camera();
          wait(SETTLE);
          near(m.camera(), from);
          m.do((c) => c.panBy(dx, dy));
          wait(SETTLE);
          near(m.camera(), { x: from.x + dx, y: from.y + dy, k: from.k });
        });
      }),
      { numRuns: 80 },
    );
  });

  it('a revealed card ends centred between the chrome bands, even as it takes focus on the way', async () => {
    await fc.assert(
      fc.property(contentRect, stageSize, heading, cardRect, int(0, 160), (content, size, before, card, focusAfter) => {
        withStage(content, size, (m) => {
          m.do(before.run);
          wait(SETTLE);
          fc.pre(fitsWithMargin(m.camera(), card, size));
          m.do((c) => c.centerOn({ x: card.x + card.width / 2, y: card.y + card.height / 2 }));
          wait(focusAfter);
          m.do((c) => c.ensureVisible(card));
          wait(SETTLE);
          const box = onStage(m.camera(), card);
          expect((box.left + box.right) / 2).toBeCloseTo(size.width / 2, 3);
          expect((box.top + box.bottom) / 2).toBeCloseTo((CHROME_INSET.top + size.height - CHROME_INSET.bottom) / 2, 3);
        });
      }),
      { numRuns: 80 },
    );
  });

  it('a focused card that fits ends on stage clear of the chrome bands, and one already there does not move the camera', async () => {
    await fc.assert(
      fc.property(contentRect, stageSize, heading, cardRect, (content, size, before, card) => {
        withStage(content, size, (m) => {
          m.do(before.run);
          wait(SETTLE);
          const from = m.camera();
          fc.pre(fitsWithMargin(from, card, size));
          m.do((c) => c.ensureVisible(card));
          wait(SETTLE);
          const box = onStage(m.camera(), card);
          expect(box.left).toBeGreaterThanOrEqual(MARGIN - EPS);
          expect(box.right).toBeLessThanOrEqual(size.width - MARGIN + EPS);
          expect(box.top).toBeGreaterThanOrEqual(CHROME_INSET.top + MARGIN - EPS);
          expect(box.bottom).toBeLessThanOrEqual(size.height - CHROME_INSET.bottom - MARGIN + EPS);
          expect(m.camera().k).toBeCloseTo(from.k, 9);
          const there = m.camera();
          m.do((c) => c.ensureVisible(card));
          wait(SETTLE);
          near(m.camera(), there);
        });
      }),
      { numRuns: 80 },
    );
  });

  it('a view fits its members clear of the chrome bands, never past 100%', async () => {
    await fc.assert(
      fc.property(contentRect, stageSize, heading, contentRect, (content, size, before, members) => {
        withStage(content, size, (m) => {
          m.do(before.run);
          m.do((c) => c.fitRect(members));
          wait(SETTLE);
          const t = m.camera();
          expect(t.k).toBeLessThanOrEqual(1 + EPS);
          const box = onStage(t, members);
          expect(box.left).toBeGreaterThanOrEqual(-EPS);
          if (t.k > MIN_ZOOM + EPS) {
            expect(box.right).toBeLessThanOrEqual(size.width + EPS);
            expect(box.top).toBeGreaterThanOrEqual(CHROME_INSET.top - EPS);
            expect(box.bottom).toBeLessThanOrEqual(size.height - CHROME_INSET.bottom + EPS);
          }
        });
      }),
      { numRuns: 80 },
    );
  });

  it('whatever is pressed, whenever, and however the stage resizes or hides, the camera stays finite and in range, and comes to rest', async () => {
    const press = fc.oneof(
      heading.map((h) => (m: Mounted) => m.do(h.run)),
      zoomPress.map((z) => (m: Mounted) => m.do(z.run)),
      fc.tuple(int(-400, 400), point).map(([d, p]) => (m: Mounted) => m.wheel(d, p)),
      fc.tuple(point, step, step).map(([p, dx, dy]) => (m: Mounted) => drag(m, p, dx, dy)),
      stageSize.map((s) => (m: Mounted) => m.resize(s)),
      fc.oneof(heading, zoomPress).map((last) => (m: Mounted) => {
        m.do(last.run);
        m.resize({ width: 0, height: 0 });
      }),
    );
    await fc.assert(
      fc.property(contentRect, stageSize, fc.array(fc.tuple(press, int(0, 200)), { maxLength: 10 }), (content, size, presses) => {
        withStage(content, size, (m) => {
          const sane = () => {
            const { x, y, k } = m.camera();
            expect([x, y, k].every(Number.isFinite)).toBe(true);
            expect(k).toBeGreaterThanOrEqual(MIN_ZOOM - EPS);
            expect(k).toBeLessThanOrEqual(MAX_ZOOM + EPS);
          };
          for (const [p, ms] of presses) {
            p(m);
            sane();
            wait(ms);
            sane();
          }
          wait(SETTLE);
          expect(m.stage.hasAttribute('data-moving')).toBe(false);
          const rest = m.camera();
          wait(SETTLE);
          expect(m.camera()).toEqual(rest);
        });
      }),
      { numRuns: 120 },
    );
  });
});

describe('the first camera', () => {
  it('a stage that mounts with no size ignores moves, then opens as if it had mounted at its first real one', async () => {
    await fc.assert(
      fc.property(contentRect, stageSize, fc.constantFrom({ width: 0, height: 0 }, { width: 900, height: 0 }, { width: 0, height: 600 }), fc.array(fc.oneof(heading, zoomPress), { maxLength: 4 }), (content, size, none, moves) => {
        withStage(content, none, (m) => {
          const unsized = m.camera();
          for (const mv of moves) {
            m.do(mv.run);
            wait(50);
            expect(m.camera()).toEqual(unsized);
          }
          wait(SETTLE);
          expect(m.camera()).toEqual(unsized);
          m.resize(none);
          m.resize(size);
          wait(SETTLE);
          near(m.camera(), openingTransform(content, size, CHROME_INSET));
          // Only the first real size opens the diagram; a later resize leaves the camera where the reader put it.
          m.resize({ width: size.width + 100, height: size.height + 50 });
          near(m.camera(), openingTransform(content, size, CHROME_INSET));
        });
      }),
      { numRuns: 60 },
    );
  });

  it('a camera kept across a live reload is applied once, then forgotten', async () => {
    await fc.assert(
      fc.property(contentRect, stageSize, fc.record({ x: step, y: step, k: fc.double({ min: MIN_ZOOM, max: MAX_ZOOM, noNaN: true }) }), (content, size, kept) => {
        storeViewport(kept);
        withStage(content, size, (m) => {
          near(m.camera(), kept);
          expect(readStoredViewport()).toBeNull();
        });
        withStage(content, size, (m) => near(m.camera(), openingTransform(content, size, CHROME_INSET)));
      }),
      { numRuns: 60 },
    );
  });

  it('Fit shows the whole diagram from anywhere, on the way to somewhere else too', async () => {
    await fc.assert(
      fc.property(contentRect, stageSize, heading, int(0, 200), (content, size, before, ms) => {
        withStage(content, size, (m) => {
          m.do(before.run);
          wait(ms);
          m.do((c) => c.fit());
          wait(SETTLE);
          near(m.camera(), fitTransform(content, size, { inset: CHROME_INSET }));
        });
      }),
      { numRuns: 60 },
    );
  });
});
