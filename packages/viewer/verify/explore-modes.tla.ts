import { explore, INITIAL, isRouting, routeOf, type ExploreState } from '../src/explore/state.ts';

type Id = 'a' | 'b' | 'c';

let s: ExploreState = INITIAL;

export const select = (id: Id | null, reveal: boolean) => {
  s = explore(s, { type: 'select', id, reveal });
};
export const clear = () => {
  s = explore(s, { type: 'clear' });
};
export const search = (query: '' | 'a' | null) => {
  s = explore(s, { type: 'search', query });
};
export const toggleTrace = () => {
  s = explore(s, { type: 'toggleTrace' });
};
export const toggleRoute = () => {
  s = explore(s, { type: 'toggleRoute' });
};
export const togglePlay = () => {
  s = explore(s, { type: 'togglePlay' });
};
/** parseHash(formatHash(s)) on a reload, or for whoever opens the copied address. tla-ts has no URLSearchParams. */
export const reopen = () => {
  s = { ...INITIAL, selected: s.selected, reveal: s.selected ? 1 : 0, mode: routeOf(s.mode) ?? INITIAL.mode, playing: s.playing };
};
/** ExploreProvider's hashchange listener, for an address that names one card. */
export const goToCard = (id: Id) => {
  s = explore(s, { type: 'replace', state: { ...INITIAL, selected: id, reveal: s.reveal + 1 } });
};

/** @view */
export const seen = () => ({ selected: s.selected, query: s.query, mode: s.mode, playing: s.playing });

export const routingHasNoSelection = () => !isRouting(s.mode) || s.selected === null;
export const routeEndsDiffer = () => s.mode.kind !== 'route' || s.mode.from !== s.mode.to;
export const clearEndsSelectionSearchAndRoute = () => {
  const out = explore(s, { type: 'clear' });
  return out.selected === null && out.query === null && !isRouting(out.mode);
};
export const clearKeepsTraceAndPlayback = () => {
  const out = explore(s, { type: 'clear' });
  return (out.mode.kind === 'trace') === (s.mode.kind === 'trace') && out.playing === s.playing;
};
export const routeKeyStartsOrEndsARoute = () => isRouting(explore(s, { type: 'toggleRoute' }).mode) !== isRouting(s.mode);
export const traceWaitsForARoute = () => !isRouting(s.mode) || explore(s, { type: 'toggleTrace' }).mode === s.mode;
export const emptyCanvasKeepsTheMode = () => explore(s, { type: 'select', id: null }).mode === s.mode;
export const pickingTheStartAgainKeepsWaiting = () => s.mode.kind !== 'pickEnd' || explore(s, { type: 'select', id: s.mode.from }).mode === s.mode;
export const aCardClickLeavesAShownRouteForThatCard = () => {
  if (s.mode.kind !== 'route') return true;
  const out = explore(s, { type: 'select', id: 'c' });
  return out.selected === 'c' && !isRouting(out.mode);
};
export const pickingAnEndLeavesTheCameraAlone = () =>
  !isRouting(s.mode) || s.mode.kind === 'route' || explore(s, { type: 'select', id: 'c', reveal: true }).reveal === s.reveal;
