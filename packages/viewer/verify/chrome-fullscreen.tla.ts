import { shell, SHELL, type Shell } from '../src/chrome/shell.ts';

// ViewerShell's `present` and its fullscreenchange listener against the browser, which grants, refuses
// and ends full screen some frames after it is asked, in any order, and lets the user leave it at any time.

const MOST_IN_FLIGHT = 4;

let v: Shell = SHELL;
/** ViewerShell's `latest.current.presenting`: moves ahead of the render. */
let latest = false;
/** ViewerShell's `leaving.current` */
let leaving = false;
/** document.fullscreenElement !== null */
let fullscreen = false;
let inFlight: ('enter' | 'exit')[] = [];
/** The user has stopped pressing keys. */
let done = false;
/** What the last F, or leaving full screen since, asked for. */
let asked = false;
/** The browser refused the last request for full screen it answered. */
let refused = false;

const enter = () => {
  // Chromium answers a request made while still full screen at once, and does nothing.
  if (!fullscreen) inFlight = [...inFlight, 'enter'];
};
const exit = () => {
  leaving = true;
  inFlight = [...inFlight, 'exit'];
};
const present = (on: boolean) => {
  latest = on;
  v = shell(v, { type: 'present', on });
  if (leaving) return;
  if (on) enter();
  else if (fullscreen) exit();
};
const onFullscreenChange = () => {
  if (fullscreen) {
    if (!latest) exit();
  } else if (leaving) {
    leaving = false;
    if (latest) enter();
  } else present(false);
};

/** Full screen ends once, whoever asked: Chromium answers every request to leave with it. */
const end = () => {
  inFlight = inFlight.filter((r) => r !== 'exit');
  if (!fullscreen) return;
  fullscreen = false;
  onFullscreenChange();
};

export const pressF = () => {
  if (done || inFlight.length >= MOST_IN_FLIGHT) return;
  asked = !v.presenting;
  present(!latest);
};
export const pressZ = () => {
  if (done || latest) return;
  v = shell(v, { type: 'focus', on: !v.focused });
};
/** The browser's own Esc or F11. While the viewer's own request to leave is on its way it can only look like that one landing. */
export const leaveFullscreen = () => {
  if (done || !fullscreen) return;
  if (!inFlight.includes('exit')) asked = false;
  end();
};
export const stop = () => {
  done = true;
};
/** @fair */
export const settle = (granted: boolean, at: 0 | 1 | 2 | 3) => {
  const next = inFlight[at];
  if (next === undefined) return;
  inFlight = inFlight.filter((_, i) => i !== at);
  if (next === 'exit') return end();
  refused = !granted;
  if (fullscreen || !granted) return;
  fullscreen = true;
  onFullscreenChange();
};

const quiet = () => inFlight.length === 0;

export const theRefAndTheScreenAgree = () => latest === v.presenting;
export const itAsksToLeaveOnceAndOnlyFromFullScreen = () => inFlight.filter((r) => r === 'exit').length === (leaving ? 1 : 0) && (!leaving || fullscreen);
export const fullScreenNeverOutlivesThePresentation = () => !quiet() || !fullscreen || v.presenting;
export const itPresentsWhenTheLastPressSaysSo = () => !quiet() || v.presenting === asked;
export const aPresentationFillsTheScreenUnlessRefused = () => !quiet() || !v.presenting || fullscreen || refused;

/** @leadsTo quiet */
export const fullScreenSettles = () => done;
