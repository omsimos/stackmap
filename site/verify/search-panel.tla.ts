// Focus in the docs search: SearchPalette in components/docs/Search.tsx and the shortcut listener in DocsNav.tsx.
// Hand-modelled: React's effect and its cleanup, the frame that focuses the field, and the browser moving focus.

/** `button`: where the reader was. `page`: the body, where focus falls when what had it goes away. */
type Focus = 'button' | 'other' | 'page' | 'field';

/** The panel's onMouseDown prevents the default for everything but the field. */
const PANEL_KEEPS_FOCUS = true;

/** prefers-reduced-motion: with it a close is immediate, without it the panel fades for 120 ms first. */
let reduced: boolean;
let searching = false;
let focus: Focus = 'button';
/** The effect's document.activeElement, and SearchPalette's `refocus` ref. */
let back: Focus = 'button';
let refocus = true;
let framePending = false;
/** The panel is on its way out: `closing`, with its timeout. */
let closing = false;
/** A result was opened since the panel last did, so focus is the next page's business. */
let went = false;
/** The reader has asked for the panel to close since it opened. */
let asked = false;

const setSearching = (on: boolean) => {
  if (on === searching) return;
  searching = on;
  if (on) {
    back = focus;
    refocus = true;
    framePending = true;
    went = false;
    asked = false;
    return;
  }
  framePending = false;
  closing = false;
  if (focus === 'field') focus = 'page';
  if (refocus) focus = back;
};
const close = (toWhereItWas: boolean) => {
  if (closing) return;
  asked = true;
  refocus = toWhereItWas;
  if (reduced) setSearching(false);
  else closing = true;
};

/** The reader's motion setting, which can change between openings. */
export const switchMotion = () => {
  if (!searching) reduced = !reduced;
};
export const pressShortcut = () => {
  asked = searching;
  setSearching(!searching);
};
export const moveFocus = (to: 'button' | 'other') => {
  if (!searching) focus = to;
};
/** The requestAnimationFrame after an open. @fair */
export const drawFrame = () => {
  if (!framePending) return;
  framePending = false;
  focus = 'field';
};
/** A heading, a gap or the foot of the panel: nothing there takes focus. */
export const pressPanel = () => {
  if (searching && !PANEL_KEEPS_FOCUS) focus = 'page';
};
export const pressEscape = () => {
  if (focus === 'field') close(true);
};
export const openResult = () => {
  if (focus !== 'field' || closing) return;
  went = true;
  close(false);
};
/** @fair */
export const finishClosing = () => {
  if (closing) setSearching(false);
};

export const anOpenPanelKeepsItsKeys = () => !searching || framePending || focus === 'field';
/** @always */
export const closingPutsTheFocusBackUnlessAResultWasOpened = (before: { searching: boolean; back: Focus }) =>
  !before.searching || searching || (went ? focus !== before.back || before.back === 'page' : focus === before.back);
/** @always */
export const itClosesOnlyWhenAskedSinceItOpened = (before: { searching: boolean }) => !before.searching || searching || asked;

const settled = () => !framePending;
/** @leadsTo settled */
export const anOpenPanelWaitsForItsFrame = () => framePending;
