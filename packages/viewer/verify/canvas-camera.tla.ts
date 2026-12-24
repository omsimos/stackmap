// canvas/useZoom.ts drives d3 transitions, which can't be imported here: each action mirrors the function it names, on
// one axis and three zoom levels. A transition is queued by a press, starts on the next frame (which cuts short the one
// under way), glides anywhere, then lands.

type X = -1 | 1;
type K = 1 | 3;
interface Camera {
  x: number;
  k: number;
}

const FITTED: Camera = { x: 0, k: 2 };
const PRESSES = 3;

let camera: Camera = FITTED;
let target: Camera = FITTED;
/** Where each transition ends. */
let queued: Camera[] = [];
let running: Camera | null = null;
let presses = 0;
/** Where the user's moves add up to, each made where the last one ends. */
let asked: Camera = FITTED;

const same = (a: Camera, b: Camera) => a.x === b.x && a.k === b.k;
const atRest = () => running === null && queued.length === 0;
const press = () => {
  if (presses >= PRESSES) return false;
  presses += 1;
  return true;
};
const interrupt = () => {
  running = null;
  queued = [];
};
/** `move` */
const move = (to: Camera, instant: boolean) => {
  target = to;
  if (instant) {
    interrupt();
    camera = to;
  } else queued = [...queued, to];
};
/** The `start.user zoom.user` listener: `live` while the event d3 reports is still being dispatched. */
const report = (at: Camera, live: boolean) => {
  camera = at;
  if (!live) return;
  interrupt();
  target = at;
};

/** `panBy`; `instant` for a held arrow */
export const pan = (d: -1 | 1, instant: boolean) => {
  if (!press()) return;
  move({ x: target.x + d, k: target.k }, instant);
  asked = { x: asked.x + d, k: asked.k };
};
/** `centerOn` */
export const centre = (x: X, instant: boolean) => {
  if (!press()) return;
  move({ x, k: target.k }, instant);
  asked = { x, k: asked.k };
};
/** `fit` and `fitRect` */
export const fit = () => {
  if (!press()) return;
  move(FITTED, false);
  asked = FITTED;
};
/** `zoomIn` and `zoomOut` */
export const zoom = (step: -1 | 1) => {
  if (!press()) return;
  move({ x: target.x, k: Math.min(3, Math.max(1, target.k + step)) }, false);
  asked = { x: asked.x, k: Math.min(3, Math.max(1, asked.k + step)) };
};
/** A wheel tick, whose event d3 goes on reporting for the glides of the next 150ms */
export const wheel = (k: K) => {
  if (!press()) return;
  report({ x: camera.x, k }, true);
  asked = camera;
};
/** A press on the stage, and the drag it may become */
export const drag = (x: X, moved: boolean) => {
  if (!press()) return;
  report(moved ? { x, k: camera.k } : camera, true);
  asked = camera;
};

/** @fair */
export const start = () => {
  if (queued.length === 0) return;
  running = queued[0]!;
  queued = queued.slice(1);
};
export const glide = (x: X, k: K) => {
  if (running === null || queued.length > 0) return;
  report({ x, k }, false);
};
/** @fair */
export const land = () => {
  if (running === null || queued.length > 0) return;
  report(running, false);
  running = null;
};

export const movesAddUp = () => same(target, asked);
export const theCameraEndsOnItsTarget = () => same(queued.length > 0 ? queued[queued.length - 1]! : (running ?? camera), target);

/**
 * The user stops after PRESSES moves.
 * @eventuallyAlways
 */
export const theCameraComesToRest = () => atRest();
