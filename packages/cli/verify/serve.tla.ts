import { isStale } from '../../viewer/src/live.ts';

// `serve`'s `publish` and `/events` (../src/serve.ts) with one browser tab running `connectLive` (viewer/src/live.ts).
// The real `isStale` decides when the tab reloads.
type Build = 'x' | 'y';
type Status = { ok: boolean; diagnostics: []; build: Build | 'none' };
type Tab = { page: Build | 'none'; link: 'loading' | 'connecting' | 'open' };
const MAX_CHANGES = 4;

let build: Build | 'none' = 'none';
let page: Build | 'none' = 'none';
let state: Status = { ok: false, diagnostics: [], build: 'none' };
let last: Build | 'broken' | null = null;
let tab: Tab | null = null;
let inbox: Status[] = [];
let shown: Status | null = null;
let changes = 0;
/** a tab was told to reload for the build it shows */
let needless = false;

const reload = () => {
  tab = { page: 'none', link: 'loading' };
  inbox = [];
  shown = null;
};

export const publish = (html: Build | null) => {
  if (changes === MAX_CHANGES || last === (html ?? 'broken')) return;
  changes++;
  last = html ?? 'broken';
  if (html !== null) {
    build = html;
    page = html;
  }
  state = { ok: html !== null, diagnostics: [], build };
  if (tab?.link === 'open') inbox = [...inbox, state];
};
/** serve stops and starts again on a file that is `html`, or broken; the tab outlives it */
export const restart = (html: Build | null) => {
  if (changes === MAX_CHANGES || last === null) return;
  changes++;
  last = html ?? 'broken';
  build = html ?? 'none';
  page = build;
  state = { ok: html !== null, diagnostics: [], build };
  if (tab && tab.link !== 'loading') tab = { ...tab, link: 'connecting' };
  inbox = [];
};
export const openTab = () => {
  if (tab === null && last !== null) reload();
};
/** @fair GET / */
export const load = () => {
  if (tab?.link === 'loading') tab = { page, link: 'connecting' };
};
/** @fair GET /events, or the EventSource trying again */
export const connect = () => {
  if (tab?.link !== 'connecting') return;
  tab = { ...tab, link: 'open' };
  inbox = [state];
};
/** @fair */
export const receive = () => {
  const [message, ...rest] = inbox;
  if (message === undefined || tab === null) return;
  if (isStale({ events: '/events', build: tab.page }, message)) {
    needless ||= message.build === tab.page;
    return reload();
  }
  inbox = rest;
  shown = message;
};

const settled = () => tab?.link === 'open' && inbox.length === 0;
export const pageMatchesTheAnnouncedBuild = () => page === build && state.build === build;
export const settledTabShowsTheLastGoodBuild = () => !settled() || build === 'none' || tab?.page === build;
export const settledTabKnowsWhetherTheFileIsValid = () => !settled() || shown?.ok === state.ok;
export const neverReloadsForTheBuildItShows = () => !needless;
/** @eventuallyAlways */
export const tabSettles = () => tab === null || settled();
