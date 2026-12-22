// The gallery's kind filter: ExampleGrid and KindParam in components/examples/ExampleGrid.tsx, with Next's
// useSearchParams, which renders each new address some time after it is in the address bar.
// Assumes React commits one address before the reader changes it twice more; see `hear`.

type Param = 'none' | 'junk' | 'workflow' | 'sequence';
type Kind = 'all' | 'workflow' | 'sequence';

const kindOf = (p: Param): Kind => (p === 'workflow' || p === 'sequence' ? p : 'all');

let address: Param = 'none';
/** Addresses the router has been given and React has not rendered. */
let news: Param[] = [];
/** The `kind` KindParam last rendered with; 'unread' until its first effect. */
let heard: Param | 'unread' = 'unread';
let kind: Kind = 'all';
/** The reader has left the page alone. */
let left = false;

const goTo = (to: Param) => {
  address = to;
  news = [...news, to];
};

/** Arriving on a link to the page, with or without a kind. */
export const arrive = (at: Param) => {
  if (left || heard !== 'unread' || news.length > 0) return;
  goTo(at);
};
/** A pill: `pick`. */
export const pick = (k: Kind) => {
  if (left || heard === 'unread' || news.length >= 2) return;
  kind = k;
  goTo(k === 'all' ? 'none' : k);
};
/** A link to this same page: the nav's Examples, say, which has no kind. */
export const follow = (to: Param) => {
  if (left || heard === 'unread' || news.length >= 2) return;
  goTo(to);
};
export const leaveAlone = () => {
  left = true;
};
/** KindParam renders with the next address, and its effect runs when the parameter changed. @fair */
export const hear = () => {
  const [next, ...rest] = news;
  if (next === undefined) return;
  news = rest;
  if (next === heard) return;
  heard = next;
  kind = kindOf(next);
};

export const onceSettledTheFilterIsTheAddress = () => heard === 'unread' || news.length > 0 || kind === kindOf(address);

const settled = () => news.length === 0;
/** @leadsTo settled */
export const leftAloneItSettles = () => left;
