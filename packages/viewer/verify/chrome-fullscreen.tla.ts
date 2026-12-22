import { shell, SHELL, type Shell } from '../src/chrome/shell.ts';

// ViewerShell's `present` and its fullscreenchange listener against the browser, which grants, refuses and ends
// full screen some frames after it is asked, and lets the user leave it at any time.

const MOST_IN_FLIGHT = 4;

let v: Shell = SHELL;
/** ViewerShell's `latest.current.presenting`: moves ahead of the render. */
let latest = false;
/** document.fullscreenElement !== null */
let fullscreen = false;
let inFlight: ('enter' | 'exit')[] = [];
/** The user has stopped pressing keys. */
let done = false;

const present = (on: boolean) => {
  latest = on;
  v = shell(v, { type: 'present', on });
  if (on) inFlight = [...inFlight, 'enter'];
  else if (fullscreen) inFlight = [...inFlight, 'exit'];
};
const onFullscreenChange = () => {
  if (!fullscreen) present(false);
  else if (!latest) inFlight = [...inFlight, 'exit'];
};

export const pressF = () => {
  if (done || inFlight.length >= MOST_IN_FLIGHT) return;
  present(!latest);
};
export const pressZ = () => {
  if (done || latest) return;
  v = shell(v, { type: 'focus', on: !v.focused });
};
/** The browser's own Esc or F11. */
export const leaveFullscreen = () => {
  if (done || !fullscreen) return;
  fullscreen = false;
  onFullscreenChange();
};
export const stop = () => {
  done = true;
};
/** @fair */
export const settle = (granted: boolean) => {
  const [next, ...rest] = inFlight;
  if (next === undefined) return;
  inFlight = rest;
  const before = fullscreen;
  fullscreen = next === 'enter' ? fullscreen || granted : false;
  if (fullscreen !== before) onFullscreenChange();
};

export const theRefAndTheScreenAgree = () => latest === v.presenting;
export const fullScreenNeverOutlivesThePresentation = () => inFlight.length > 0 || !fullscreen || v.presenting;

const quiet = () => inFlight.length === 0;
/** @leadsTo quiet */
export const fullScreenSettles = () => done;
