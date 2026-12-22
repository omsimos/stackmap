import { explore as reduce, INITIAL, isRouting, type ExploreAction, type ExploreState } from '../src/explore/state.ts';
import { shell, SHELL, type Shell } from '../src/chrome/shell.ts';

// Who hears a key depends on where focus is and on what is mounted, so this pairs the two real reducers with the
// key and click handlers of Toolbar, SearchPanel, SceneLayers' Card, DiagramCanvas, ViewerShell and PresentBar.

type Id = 'a' | 'b';
/** `page`: the body, where focus falls when the focused element unmounts or a click lands on nothing focusable. */
type Focus = 'page' | 'card' | 'stage' | 'searchBox' | 'toolbar' | 'inspector';

let s: ExploreState = INITIAL;
let v: Shell = SHELL;
/** `reveal` only counts camera moves and grows without end; no rule here reads it. */
const explore = (from: ExploreState, a: ExploreAction): ExploreState => ({ ...reduce(from, a), reveal: 0 });
/** Toolbar's own state: lost when the toolbar unmounts. */
let lensOpen = false;
let focus: Focus = 'page';
/** From here on the user only presses Escape. */
let leaving = false;

/** Folded, it is one button that keeps the toolbar's keys and its search box. */
const toolbarMounted = () => !v.presenting;
const buttonsMounted = () => toolbarMounted() && !v.toolbarHidden;
const inspectorMounted = () => !v.presenting && !v.focused;
const lensShown = () => toolbarMounted() && lensOpen && s.query === null;
const popoversClosed = () => s.query === null && !lensShown();

/** React unmounts what the new shell state hides; focus inside it falls to the body. */
const settle = (next: Shell) => {
  const folds = next.toolbarHidden !== v.toolbarHidden;
  v = next;
  if (!toolbarMounted() || (folds && v.toolbarHidden)) {
    lensOpen = false;
    s = explore(s, { type: 'search', query: null });
    if (focus === 'searchBox') focus = 'page';
  }
  if (focus === 'toolbar' && (folds || !toolbarMounted())) focus = 'page';
  if (focus === 'inspector' && !inspectorMounted()) focus = 'page';
};
/** Toolbar's pointerdown listener, there only while it has a popover open. */
const pressOutsideToolbar = () => {
  if (popoversClosed()) return;
  lensOpen = false;
  s = explore(s, { type: 'search', query: null });
};

export const clickCard = (id: Id) => {
  if (leaving) return;
  pressOutsideToolbar();
  focus = 'card';
  s = explore(s, { type: 'select', id });
};
export const clickStage = () => {
  if (leaving) return;
  pressOutsideToolbar();
  focus = 'stage';
  s = explore(s, { type: 'select', id: null });
};
export const clickInspector = () => {
  if (leaving || !inspectorMounted()) return;
  pressOutsideToolbar();
  focus = 'inspector';
};
export const clickSearch = () => {
  if (leaving || !buttonsMounted()) return;
  const opening = s.query === null;
  s = explore(s, { type: 'search', query: opening ? '' : null });
  if (opening) lensOpen = false;
  focus = opening ? 'searchBox' : 'toolbar';
};
export const clickLens = () => {
  if (leaving || !buttonsMounted()) return;
  lensOpen = !lensShown();
  s = explore(s, { type: 'search', query: null });
  focus = 'toolbar';
};
/** The padding or caption of an open popover: nothing there takes focus, so the toolbar around it does. */
export const clickPopoverPadding = () => {
  if (leaving || popoversClosed()) return;
  focus = 'toolbar';
};
export const clickRoute = () => {
  if (leaving || !buttonsMounted()) return;
  focus = 'toolbar';
  s = explore(s, { type: 'toggleRoute' });
};
export const clickPresent = () => {
  if (leaving || !buttonsMounted()) return;
  settle(shell(v, { type: 'present', on: true }));
};
export const clickHideOrShow = () => {
  if (leaving || !toolbarMounted()) return;
  settle(shell(v, { type: 'toolbar', hidden: !v.toolbarHidden }));
};
export const tabTo = (to: 'card' | 'stage' | 'toolbar' | 'inspector') => {
  if (leaving || (to === 'toolbar' && !toolbarMounted()) || (to === 'inspector' && !inspectorMounted())) return;
  focus = to;
};
export const type = () => {
  if (leaving || focus !== 'searchBox') return;
  s = explore(s, { type: 'search', query: 'a' });
};
export const chooseResult = (id: Id) => {
  if (leaving || focus !== 'searchBox') return;
  s = explore(explore(s, { type: 'select', id, reveal: true }), { type: 'search', query: null });
  focus = 'card';
};
export const pressF = () => {
  if (leaving || focus === 'searchBox') return;
  settle(shell(v, { type: 'present', on: !v.presenting }));
};
export const pressZ = () => {
  if (leaving || focus === 'searchBox') return;
  settle(shell(v, { type: 'focus', on: !v.focused }));
};
export const pressH = () => {
  if (leaving || focus === 'searchBox') return;
  settle(shell(v, { type: 'toolbar', hidden: !v.toolbarHidden }));
};
export const pressR = () => {
  if (leaving || focus === 'searchBox' || !toolbarMounted()) return;
  s = explore(s, { type: 'toggleRoute' });
};
export const pressSlash = () => {
  if (leaving || focus === 'searchBox' || !toolbarMounted()) return;
  // SearchPanel focuses its box as it mounts, not when it is already open.
  if (s.query === null) focus = 'searchBox';
  s = explore(s, { type: 'search', query: '' });
  lensOpen = false;
};

export const startLeaving = () => {
  leaving = true;
};
/** @fair */
export const pressEscape = () => {
  if (!leaving) return;
  if (v.presenting) return settle(shell(v, { type: 'present', on: false }));
  if (!popoversClosed()) {
    lensOpen = false;
    s = explore(s, { type: 'search', query: null });
    if (focus === 'searchBox') focus = 'toolbar';
  } else if (focus === 'card' || focus === 'stage') s = explore(s, { type: 'clear' });
  else if (toolbarMounted() && (focus === 'page' || isRouting(s.mode))) s = explore(s, { type: 'clear' });
};

const routeEnded = () => !isRouting(s.mode);
const presentationEnded = () => !v.presenting;

/** @leadsTo presentationEnded */
export const escapeEndsAPresentation = () => leaving;
/** @leadsTo popoversClosed */
export const escapeClosesPopovers = () => leaving;
/** @leadsTo routeEnded */
export const escapeEndsARoute = () => leaving;

export const aSearchDimsOnlyWithItsBoxOnScreen = () => s.query === null || toolbarMounted();

export const onePopoverAtATime = () => !(lensShown() && s.query !== null);
