// The search index: loadIndex in components/docs/Search.tsx and the effect that calls it on every open, against a
// network that answers late or not at all. `cached` outlives the panel; what the panel shows does not.

/** The shared promise: absent, still out, or settled either way. */
type Cached = 'none' | 'pending' | 'loaded' | 'rejected';

let cached: Cached = 'none';
let inFlight: number = 0;
let open = false;
/** The panel's own `.then` on the promise, not yet called. */
let waiting = false;
let rows = false;
/** The load failed in front of this panel, which says nothing until the next open. */
let failedHere = false;

export const openPanel = () => {
  if (open) return;
  open = true;
  failedHere = cached === 'rejected';
  if (cached === 'none') {
    cached = 'pending';
    inFlight += 1;
  }
  waiting = cached === 'pending';
  rows = cached === 'loaded';
};
export const closePanel = () => {
  open = false;
};
/** Another docs page: its panel starts closed and empty, and the module keeps its promise. */
export const navigate = () => {
  open = false;
  waiting = false;
  rows = false;
  failedHere = false;
};
/** @strongFair */
export const succeed = () => {
  if (inFlight === 0) return;
  inFlight -= 1;
  cached = 'loaded';
  if (waiting) rows = true;
  waiting = false;
};
/** The connection drops, or the server says no. loadIndex's catch runs before the panel hears of it. */
export const fail = () => {
  if (inFlight === 0) return;
  inFlight -= 1;
  cached = 'none';
  if (waiting) failedHere = open;
  waiting = false;
};

export const oneRequestAtATime = () => inFlight === (cached === 'pending' ? 1 : 0);
export const aFailureIsNotKept = () => cached !== 'rejected';
export const anOpenPanelHasRowsOrIsWaitingOrSawItFail = () => !open || rows || waiting || failedHere;
export const anOpenPanelNeverMissesALoadedIndex = () => !open || cached !== 'loaded' || rows;

/** @always */
export const aLoadedIndexIsNeverFetchedAgain = (before: { cached: Cached }) => before.cached !== 'loaded' || cached === 'loaded';
/** @always */
export const openingWithNothingKeptFetches = (before: { cached: Cached; open: boolean }) => before.open || !open || before.cached !== 'none' || inFlight === 1;

const answered = () => !waiting;
/** @leadsTo answered */
export const aPanelIsWaiting = () => waiting;
