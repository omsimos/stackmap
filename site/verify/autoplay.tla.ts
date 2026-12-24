// The embedded viewer's flow: useAutoplay in components/viewer/EmbeddedViewer.tsx, its timer and its
// IntersectionObserver, while the reader scrolls and presses Play. Each scroll past the edge is one observer entry.

let playing = false;
let paused = false;
let visible: boolean;
/** The observer's last word; false until its first callback. */
let onScreen = false;
let timer: 'running' | 'fired' = 'running';
/** Whether the reader has pressed Play or Stop, and whether the last press was with the frame out of sight. */
let touched = false;
let pressedOutOfSight = false;

export const scroll = () => {
  visible = !visible;
};
export const pressPlay = () => {
  playing = !playing;
  touched = true;
  pressedOutOfSight = !onScreen;
};
/** The 1.1 s after the viewer mounts. @fair */
export const fireTimer = () => {
  if (timer === 'fired') return;
  timer = 'fired';
  if (playing) return;
  if (onScreen) playing = true;
  else paused = true;
};
/** @fair */
export const observe = () => {
  if (visible === onScreen) return;
  onScreen = visible;
  if (!visible && playing) {
    paused = true;
    playing = false;
  } else if (visible && paused) {
    paused = false;
    playing = true;
  }
  if (visible) pressedOutOfSight = false;
};

export const nothingPlaysOutOfSightUnlessTheReaderPressedItThere = () => !playing || onScreen || pressedOutOfSight;
export const leftAloneItPlaysExactlyWhileOnScreen = () => touched || timer === 'running' || playing === onScreen;
export const leftAloneItWaitsForTheIntro = () => touched || timer === 'fired' || !playing;

const playingOrMoved = () => playing || !visible || touched;
/** @leadsTo playingOrMoved */
export const inViewAndLeftAlone = () => visible && !touched;
