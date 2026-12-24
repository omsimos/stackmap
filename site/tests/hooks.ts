import type { ReactElement, ReactNode } from 'react';

// Runs one component's own handlers and effects without a browser, against whatever the test fills its refs with:
//   vi.mock('react', async (original) => ({ ...(await original<object>()), ...(await import('./hooks')).hooks }));

interface Cell {
  value?: unknown;
  /** kept from render to render, as React keeps a setter's identity */
  send?: (a: never) => void;
  deps?: unknown[];
  undo?: void | (() => void);
}

let cells: Cell[] = [];
let next = 0;
let stale = false;
let effects: { cell: Cell; run: () => Cell['undo'] }[] = [];

const cell = (first: () => Cell): Cell => (cells[next++] ??= first());
const state = <S, A>(first: S | (() => S), step: (s: S, a: A) => S) => {
  const c = cell(() => ({ value: typeof first === 'function' ? (first as () => S)() : first }));
  c.send ??= (a: A) => {
    const value = step(c.value as S, a);
    stale ||= !Object.is(value, c.value);
    c.value = value;
  };
  return [c.value as S, c.send as (a: A) => void] as const;
};
const effect = (run: () => Cell['undo'], deps?: unknown[]) => {
  const c = cell(() => ({}));
  if (deps && c.deps?.every((d, i) => Object.is(d, deps[i]))) return;
  c.deps = deps;
  effects.push({ cell: c, run });
};

export const hooks = {
  useState: <S>(first: S | (() => S)) => state<S, S | ((s: S) => S)>(first, (s, a) => (typeof a === 'function' ? (a as (s: S) => S)(s) : a)),
  useReducer: <S, A>(step: (s: S, a: A) => S, first: S) => state<S, A>(first, step),
  useRef: (current: unknown) => cell(() => ({ value: { current } })).value,
  useId: () => cell(() => ({ value: `id${next}` })).value,
  useEffect: effect,
  useLayoutEffect: effect,
};

/** Renders `component` until its state settles; `commit` sees each result before the effects run. */
export function mount<T>(component: () => T, commit: (out: T) => void = () => {}) {
  const own: Cell[] = [];
  let out: T;
  const render = () => {
    do {
      do {
        [cells, next, stale, effects] = [own, 0, false, []];
        out = component();
      } while (stale);
      commit(out);
      const due = effects;
      for (const { cell: c } of due) c.undo?.();
      for (const { cell: c, run } of due) c.undo = run();
    } while (stale);
  };
  render();
  return {
    out: () => out,
    /** One event: everything it sets is rendered together afterwards. */
    act: (event: () => void) => {
      event();
      if (stale) render();
    },
    unmount: () => own.forEach((c) => c.undo?.()),
  };
}

export type Props = Record<string, unknown> & { children?: ReactNode };

/** Every element a component returned, itself first; what those elements would render is not run. */
export const elements = (node: ReactNode): ReactElement<Props>[] => {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!node || typeof node !== 'object' || !('props' in node)) return [];
  const element = node as ReactElement<Props>;
  return [element, ...elements(element.props.children)];
};
