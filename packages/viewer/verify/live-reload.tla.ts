import { isStale, type LiveConfig, type LiveStatus } from '../src/live.ts';

// One page of `stackmap serve` and the server behind it, across saves, invalid files and restarts.
// Hand-modelled: connectLive's three listeners (`receive`), serve's `publish` (`rebuild`), its start and /events.

type Content = 'one' | 'two' | 'broken';
type Build = 'none' | 'one' | 'two';
type Event = { type: 'diagnostics'; build: Build; ok: boolean } | { type: 'reload' } | { type: 'error' };

let file: Content = 'one';
let savesLeft: 0 | 1 | 2 | 3 = 3;
let stopsLeft: 0 | 1 | 2 = 2;

let up = true;
/** publish's `lastInput` */
let published: Content = 'one';
let build: Build = 'one';
let ok = true;

let loaded = true;
let config: LiveConfig = { events: '/events', build: 'one' };
let connected = false;
let inbox: Event[] = [];
let last: LiveStatus | null = null;
let shown: { ok: boolean; disconnected: boolean } | null = null;

const status = (): Event => ({ type: 'diagnostics', build, ok });
const goodBuild = (c: Content): Build => (c === 'broken' ? 'none' : c);

export const save = (content: Content) => {
  if (savesLeft === 0) return;
  savesLeft = (savesLeft - 1) as typeof savesLeft;
  file = content;
};
/** @fair */
export const rebuild = () => {
  if (!up || published === file) return;
  published = file;
  ok = file !== 'broken';
  if (ok) build = goodBuild(file);
  if (connected) inbox = ok ? [...inbox, status(), { type: 'reload' }] : [...inbox, status()];
};
export const stopServer = () => {
  if (!up || stopsLeft === 0) return;
  stopsLeft = (stopsLeft - 1) as typeof stopsLeft;
  up = false;
  if (connected) inbox = [...inbox, { type: 'error' }];
  connected = false;
};
/** serve builds the file once before it listens. @fair */
export const startServer = () => {
  if (up) return;
  up = true;
  published = file;
  ok = file !== 'broken';
  build = goodBuild(file);
};
/** EventSource connects, and keeps retrying; /events answers with the current status. @fair */
export const connect = () => {
  if (!loaded || connected || !up || inbox.length > 0) return;
  connected = true;
  inbox = [status()];
};

/** A retry while nothing listens on the port. @fair */
export const failToConnect = () => {
  if (!loaded || connected || up || inbox.length > 0 || shown?.disconnected) return;
  inbox = [{ type: 'error' }];
};

const reload = () => {
  loaded = false;
  connected = false;
  inbox = [];
};
/** @fair */
export const receive = () => {
  const [event, ...rest] = inbox;
  if (event === undefined) return;
  inbox = rest;
  if (event.type === 'reload') return reload();
  if (event.type === 'error') {
    shown = { ok: last?.ok ?? true, disconnected: true };
    return;
  }
  last = { ok: event.ok, diagnostics: [], build: event.build };
  if (isStale(config, last)) return reload();
  shown = { ok: event.ok, disconnected: false };
};
/** The GET a reload makes, answered once a server listens. @fair */
export const load = () => {
  if (loaded || !up) return;
  loaded = true;
  config = { events: '/events', build };
  last = null;
  shown = null;
};

/** @eventuallyAlways */
export const thePageEndsOnTheLastGoodBuild = () => loaded && (build === 'none' || config.build === build);
/** @eventuallyAlways */
export const theToastEndsOnTheServersStatus = () => shown !== null && !shown.disconnected && shown.ok === ok;
export const aPageCutOffFromTheServerSaysSo = () => !loaded || connected || inbox.length > 0 || shown === null || shown.disconnected;
