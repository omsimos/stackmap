// canvas/useZoom.ts drives d3 transitions, which can't be imported here: each action mirrors the function it names, on
// one axis and three zoom levels. A transition is queued by a press, starts on the next frame (which cuts short the one
// under way), glides anywhere, then lands.

type X = -1 | 1;
type K = 1 | 3;
interface Camera {
  x: number;
  k: number;
}
/** `head` moves know where they end and record it in `pending`; a zoom step works its end out as it starts. */
interface Move {
  id: number;
  to: Camera | null;
  step: number;
}

const FITTED: Camera = { x: 0, k: 2 };
const PRESSES = 3;

let camera: Camera = FITTED;
let pending: { id: number; to: Camera } | null = null;
let queued: Move[] = [];
let running: Move | null = null;
let presses = 0;
/** Where the user's moves add up to; null while a zoom step is under way, whose end depends on when it starts. */
let asked: Camera | null = FITTED;

const same = (a: Camera, b: Camera) => a.x === b.x && a.k === b.k;
const atRest = () => running === null && queued.length === 0;
const press = () => {
  if (presses >= PRESSES) return false;
  presses += 1;
  return true;
};

/** The `end interrupt cancel` listener in `head`. */
const over = (m: Move | null) => {
  if (m && pending && pending.id === m.id) pending = null;
};
const interruptAll = () => {
  over(running);
  for (const m of queued) over(m);
  running = null;
  queued = [];
};
/** `head` */
const headFor = (to: Camera) => {
  pending = { id: presses, to };
  queued = [...queued, { id: presses, to, step: 0 }];
};

/** `panBy`, animated */
export const pan = (d: -1 | 1) => {
  if (!press()) return;
  const base = pending ? pending.to : camera;
  headFor({ x: base.x + d, k: base.k });
  if (asked) asked = { x: asked.x + d, k: asked.k };
};
/** `panBy` with `instant`: a held arrow */
export const panNow = (d: -1 | 1) => {
  if (!press()) return;
  const base = pending ? pending.to : camera;
  pending = null;
  interruptAll();
  camera = { x: base.x + d, k: base.k };
  asked = asked ? { x: asked.x + d, k: asked.k } : camera;
};
/** `centerOn` */
export const centre = (x: X) => {
  if (!press()) return;
  headFor({ x, k: (pending ? pending.to : camera).k });
  if (asked) asked = { x, k: asked.k };
};
/** `fit` and `fitRect` */
export const fit = () => {
  if (!press()) return;
  headFor(FITTED);
  asked = FITTED;
};
/** `zoomIn` and `zoomOut` */
export const zoom = (step: -1 | 1) => {
  if (!press()) return;
  queued = [...queued, { id: presses, to: null, step }];
  asked = null;
};
/** A drag: d3 interrupts every transition, and the `zoom` listener forgets the target. */
export const drag = (x: X) => {
  if (!press()) return;
  interruptAll();
  pending = null;
  camera = { x, k: camera.k };
  asked = camera;
};

/** @fair */
export const start = () => {
  if (queued.length === 0) return;
  const next = queued[0]!;
  over(running);
  const zoomed = Math.min(3, Math.max(1, camera.k + next.step));
  running = { id: next.id, step: next.step, to: next.to ?? { x: camera.x, k: zoomed } };
  queued = queued.slice(1);
};
export const glide = (x: X, k: K) => {
  if (running === null || queued.length > 0) return;
  camera = { x, k };
};
/** @fair */
export const land = () => {
  if (running === null || queued.length > 0) return;
  camera = running.to!;
  over(running);
  running = null;
  if (!asked) asked = camera;
};

export const noTargetOutlivesItsMove = () => !atRest() || pending === null;
export const movesAddUp = () => !atRest() || asked === null || same(camera, asked);
export const theTargetIsAlwaysOnItsWay = () => pending === null || (running !== null && running.id === pending.id) || queued.some((m) => m.id === pending!.id);

/**
 * The user stops after PRESSES moves.
 * @eventuallyAlways
 */
export const theCameraComesToRest = () => atRest();
