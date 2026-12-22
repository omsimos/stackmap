import { createInFlight } from '../src/motion/inFlight.ts';

// Two diagrams on one page, each with a FlowLayer publishing to its explorer's own store and a step list reading it.

type Which = 'a' | 'b';
type Hop = 'none' | 'first' | 'second' | 'both';
const EDGES: Record<Hop, string[]> = { none: [], first: ['e1'], second: ['e2'], both: ['e1', 'e2'] };

const stores = { a: createInFlight(), b: createInFlight() };
let playing: Record<Which, boolean> = { a: false, b: false };
let drawn: Record<Which, Hop> = { a: 'none', b: 'none' };
/** What each step list last rendered: it re-reads only when its store calls it. */
let shown: Record<Which, number> = { a: 0, b: 0 };
stores.a.subscribe(() => {
  shown = { ...shown, a: stores.a.get().size };
});
stores.b.subscribe(() => {
  shown = { ...shown, b: stores.b.get().size };
});

export const play = (w: Which) => {
  playing = { ...playing, [w]: true };
};
/** One animation frame of FlowLayer's `draw`. */
export const frame = (w: Which, hop: Hop) => {
  if (!playing[w]) return;
  drawn = { ...drawn, [w]: hop };
  stores[w].set(EDGES[hop]);
};
/** FlowLayer's effect cleanup: stopped, unmounted, or a new flow. */
export const stop = (w: Which) => {
  if (!playing[w]) return;
  playing = { ...playing, [w]: false };
  drawn = { ...drawn, [w]: 'none' };
  stores[w].set([]);
};

const holds = (w: Which) => {
  const ids = EDGES[drawn[w]];
  const now = stores[w].get();
  return now.size === ids.length && ids.every((id) => now.has(id));
};
export const eachStoreHoldsItsOwnDiagram = () => holds('a') && holds('b');
export const nothingFliesWhileStopped = () => (playing.a || stores.a.get().size === 0) && (playing.b || stores.b.get().size === 0);
export const theStepListIsNeverStale = () => shown.a === stores.a.get().size && shown.b === stores.b.get().size;
