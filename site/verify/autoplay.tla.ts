// The embedded viewer's flow: useAutoplay in components/viewer/EmbeddedViewer.tsx, its timer and its
// IntersectionObserver, while the reader scrolls and presses Play. The observer goes by the last crossing it is told of.

let playing = false;
/** A start that only waits for the frame to be on screen. */
let owed = false;
let visible: boolean;
/** The observer's last word; false until its first callback. */
let onScreen = false;
let timer: 'running' | 'fired' | 'cancelled' = 'running';
/** Whether the reader has pressed Play or Stop, and whether the last press was with the frame out of sight. */
let touched = false;
let pressedOutOfSight = false;
/** The reader's last press was Stop. */
let stopped = false;

export const scroll = () => {
  visible = !visible;
};
const startIfOwed = () => {
  if (!onScreen || !owed) return;
  owed = false;
  playing = true;
};
export const pressPlay = () => {
  playing = !playing;
  owed = false;
  if (timer === 'running') timer = 'cancelled';
  touched = true;
  stopped = !playing;
  pressedOutOfSight = !onScreen;
};
/** The 1.1 s after the viewer mounts. @fair */
export const fireTimer = () => {
  if (timer !== 'running') return;
  timer = 'fired';
  owed = true;
  startIfOwed();
};
/** @fair */
export const observe = () => {
  if (visible === onScreen) return;
  onScreen = visible;
  if (!visible && playing) {
    owed = true;
    playing = false;
  }
  startIfOwed();
  if (visible) pressedOutOfSight = false;
};

export const whatTheReaderStoppedStaysStopped = () => !stopped || !playing;
export const nothingPlaysOutOfSightUnlessTheReaderPressedItThere = () => !playing || onScreen || pressedOutOfSight;
export const leftAloneItPlaysExactlyWhileOnScreen = () => touched || timer === 'running' || playing === onScreen;
export const leftAloneItWaitsForTheIntro = () => touched || timer === 'fired' || !playing;

const playingOrMoved = () => playing || !visible || touched;
/** @leadsTo playingOrMoved */
export const inViewAndLeftAlone = () => visible && !touched;
