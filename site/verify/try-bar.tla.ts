import { explore, INITIAL, isRouting, type ExploreAction, type ExploreState } from '../../packages/viewer/src/explore/state.ts';

// The try bar's buttons, useTry in components/viewer/useTry.ts, over the viewer's own reducer, while the reader also
// uses the viewer itself. Hand-modelled: `active`, `go` and `shown`, which live in the hook.

type Mode = 'select' | 'trace' | 'route' | 'find' | 'views';
type Try = Mode | 'play';
type Card = 'a' | 'b';

/** ExploreState in plain variables, and `active` as of the last dispatch: tla-ts 0.0.24 crashes on this model with the object itself. */
let selected: Card | null = null;
let query: '' | 'x' | null = null;
let kind: ExploreState['mode']['kind'] = 'neighbours';
let from: Card | null = null;
let to: Card | null = null;
let view: 'v' | null = null;
let playing = false;
let active: Mode | null = null;

/** The mode Play was pressed over; 'unpressed' once the flow stops or that mode changes. */
let playedOver: Mode | null | 'unpressed' = 'unpressed';
/** The button the last step pressed, if it was one of the bar's. */
let button: Try | null = null;
/** Play has been pressed, and since then the flow has not stopped nor the mode changed. */
let promised = false;

const activeIn = (x: ExploreState): Mode | null =>
  isRouting(x.mode) ? 'route' : x.query !== null ? 'find' : x.selected && x.mode.kind === 'trace' ? 'trace' : x.selected ? 'select' : x.view ? 'views' : null;
const modeNow = (): ExploreState['mode'] => {
  if (kind === 'pickEnd') return { kind, from: from! };
  if (kind === 'route') return { kind, from: from!, to: to! };
  return { kind };
};
const dispatch = (action: ExploreAction) => {
  const next = explore({ ...INITIAL, selected, query, mode: modeNow(), view, playing }, action);
  selected = next.selected as Card | null;
  query = next.query as '' | 'x' | null;
  kind = next.mode.kind;
  from = next.mode.kind === 'pickEnd' || next.mode.kind === 'route' ? (next.mode.from as Card) : null;
  to = next.mode.kind === 'route' ? (next.mode.to as Card) : null;
  view = next.view as 'v' | null;
  playing = next.playing;
  if (!playing || activeIn(next) !== active) promised = false;
  active = activeIn(next);
};

const on = (id: Try) => (id === 'play' ? playing : active === id);
/** Whether `shown` is `id`. */
const describes = (id: Try | null): boolean => (playing && playedOver === active ? id === 'play' : id === active);

const reset = () => {
  const tracing = kind === 'trace';
  dispatch({ type: 'clear' });
  if (tracing) dispatch({ type: 'toggleTrace' });
  if (view) dispatch({ type: 'view', id: null });
};
const go = (id: Try) => {
  if (id === 'play') {
    playedOver = active;
    dispatch({ type: 'togglePlay' });
    promised = playing;
    return;
  }
  const wasOn = on(id);
  reset();
  if (wasOn) return;
  if (id === 'find') dispatch({ type: 'search', query: 'x' });
  if (id === 'views') dispatch({ type: 'view', id: 'v' });
  if (id === 'route') dispatch({ type: 'toggleRoute' });
  if (id === 'select' || id === 'trace' || id === 'route') dispatch({ type: 'select', id: 'a' });
  if (id === 'trace') dispatch({ type: 'toggleTrace' });
  if (id === 'route') dispatch({ type: 'select', id: 'b' });
};

/** What the hook drops when it next renders. */
const render = () => {
  if (!playing || playedOver !== active) playedOver = 'unpressed';
};

export const press = (id: Try) => {
  button = id;
  go(id);
  render();
};
/** Everything the reader does in the viewer itself. */
const inViewer = (action: ExploreAction) => {
  button = null;
  dispatch(action);
  render();
};
export const clickCard = (id: Card | null) => {
  inViewer({ type: 'select', id });
};
export const escape = () => {
  inViewer({ type: 'clear' });
};
export const pressT = () => {
  if (!selected) return;
  inViewer({ type: 'toggleTrace' });
};
export const pressR = () => {
  inViewer({ type: 'toggleRoute' });
};
/** P, the viewer's own Play, or the frame scrolling out of sight and back. */
export const togglePlay = () => {
  inViewer({ type: 'togglePlay' });
};
export const search = (typed: '' | null) => {
  inViewer({ type: 'search', query: typed });
};
export const openView = (id: 'v' | null) => {
  inViewer({ type: 'view', id });
};

const pressedAMode = () => button !== null && button !== 'play';
/** @always */
export const aButtonTurnsItsModeOnAloneOrOff = (before: { active: Mode | null }) => !pressedAMode() || active === (before.active === button ? null : button);
/** @always */
export const aModeLeavesPlaybackAlone = (before: { playing: boolean }) => !pressedAMode() || playing === before.playing;
/** @always */
export const playChangesNothingButPlayback = (before: { active: Mode | null; playing: boolean }) =>
  button !== 'play' || (active === before.active && playing !== before.playing);
export const theButtonJustPressedOnIsTheOneDescribed = () => button === null || !on(button) || describes(button);
export const playIsDescribedOnlyFromItsPressUntilItStopsOrTheModeChanges = () => describes('play') === promised;
export const aModeOtherThanThePlayedOneIsDescribedAsItself = () => active === playedOver || describes(active);
