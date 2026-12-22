// `watchFile` (../src/watch.ts) reads the file and the clock through Node, which TLA-ts can't run, so each action here is
// one turn of its event loop. test/watch.property.test.ts runs these same actions beside the real one.
export type Content = 'a' | 'b' | 'gone';
type Phase = 'off' | 'building' | 'idle';
const MAX_SAVES = 4;

let disk: Content = 'a';
let saves = 0;
let event = false;
let debounce = false;
let queued = false;
let phase: Phase = 'off';
/** what `source` fingerprints: '' for a file it couldn't read, which is also how it starts */
let source: Content = 'gone';
let shown: Content | null = null;
let builds = 0;
let closed = false;

// `run`: the fingerprint and the build's own read happen in one turn.
const build = () => {
  source = disk;
  phase = 'building';
  builds++;
};

/** `heard`: the watched folder tells of it, which it doesn't for a save through a link or in a folder made again */
export const save = (content: Content, heard: boolean) => {
  if (saves === MAX_SAVES || (content === 'gone' && disk === 'gone')) return;
  saves++;
  disk = content;
  event ||= heard && phase !== 'off' && !closed;
};
/** @fair */
export const start = () => {
  if (phase === 'off') build();
};
/** @fair the `watch` callback */
export const notify = () => {
  if (!event) return;
  event = false;
  debounce = true;
};
/** @fair */
export const poll = () => {
  if (phase !== 'off' && !closed && disk !== source) debounce = true;
};
/** @fair `schedule` */
export const debounced = () => {
  if (!debounce) return;
  debounce = false;
  queued = true;
};
/** @fair `rebuild` settles */
export const finish = () => {
  if (phase !== 'building') return;
  shown = source;
  phase = 'idle';
};
/** @fair the queued `then` */
export const check = () => {
  if (!queued || phase !== 'idle') return;
  queued = false;
  if (disk !== source) build();
};
export const close = () => {
  if (phase === 'off') return;
  closed = true;
  event = false;
  debounce = false;
};

export const state = () => ({ disk, saves, shown, building: phase === 'building', queued, builds, closed });

const settled = () => phase === 'idle' && !event && disk === source && !debounce && !queued;
export const settlesOnTheLastSave = () => !settled() || closed || shown === disk;
export const buildsAtMostOncePerSave = () => builds <= saves + 1;

type Before = { phase: Phase; source: Content; queued: boolean; builds: number; closed: boolean };
/** @always */
export const neverRebuildsWhatItLastRead = (before: Before) => builds === before.builds || before.phase === 'off' || source !== before.source;
/** @always */
export const staysQuietOnceClosed = (before: Before) => !(before.closed && before.phase === 'idle' && !before.queued) || builds === before.builds;
/** @eventuallyAlways */
export const catchesUp = () => closed || shown === disk;
