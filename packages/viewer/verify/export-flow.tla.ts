// chrome/ExportMenu.tsx is React and chrome/export.ts records with MediaRecorder, so both are modelled by hand: one
// action per handler, and one per await in `run` and `exportVideo`.

type Status = 'idle' | 'busy' | 'done' | 'error';
/** `exportVideo` between its awaits: the snapshot, the frame loop, waiting for `onstop`. */
type Recording = 'none' | 'snapshot' | 'frames' | 'stopping';

const FRAMES = 2;

let open = false;
let status: Status = 'idle';
let jobs = 0;
let recording: Recording = 'none';
let recorder: 'inactive' | 'recording' = 'inactive';
let capturing = false;
let listening = false;
let hidden = false;
let recordingFailed = false;
/** What really happened to the recording, whether or not the code noticed. */
let cutShort = false;
let savedCutShort = false;
let chunks = false;
let frames = 0;

const finish = (how: 'done' | 'error') => {
  jobs -= 1;
  savedCutShort = how === 'done' && cutShort;
  cutShort = false;
  recordingFailed = false;
  status = how;
};

/** `toggle`: the button is disabled while busy. */
export const pressButton = () => {
  if (status === 'busy') return;
  if (!open) status = 'idle';
  open = !open;
};
/** Escape, a press outside, or focus leaving the menu. */
export const dismiss = () => {
  if (!open) return;
  open = false;
};
/** `run` with any still export: it closes the menu, then waits for one snapshot. */
export const chooseImage = () => {
  if (!open) return;
  open = false;
  status = 'busy';
  jobs += 1;
};
/** @fair */
export const imageEnds = (ok: boolean) => {
  if (status !== 'busy' || recording !== 'none') return;
  finish(ok ? 'done' : 'error');
};

/** `run` with `exportVideo`, up to its snapshot. */
export const chooseVideo = () => {
  if (!open) return;
  open = false;
  status = 'busy';
  jobs += 1;
  recording = 'snapshot';
  chunks = false;
  frames = 0;
};
/**
 * `starts`: whether the browser can make and start a recorder.
 * @fair
 */
export const snapshotTaken = (ok: boolean, starts: boolean) => {
  if (recording !== 'snapshot') return;
  capturing = ok;
  if (!ok || !starts) {
    capturing = false;
    recording = 'none';
    finish('error');
    return;
  }
  listening = true;
  recorder = 'recording';
  recording = 'frames';
};
/**
 * One turn of the frame loop; `draws`: whether the frame can be drawn. A hidden tab gets no frames; one that keeps coming back gets one in the end.
 * @strongFair
 */
export const tick = (draws: boolean) => {
  if (recording !== 'frames' || hidden) return;
  if (!draws) recordingFailed = true;
  frames += 1;
  if (frames < FRAMES && !recordingFailed) return;
  listening = false;
  recorder = 'inactive';
  recording = 'stopping';
};
export const recorderFails = () => {
  if (recorder !== 'recording') return;
  recordingFailed = true;
  cutShort = true;
  recorder = 'inactive';
};
export const hideTab = () => {
  if (hidden) return;
  hidden = true;
  if (recording === 'frames') cutShort = true;
  if (listening) recordingFailed = true;
};
/** @fair */
export const showTab = () => {
  if (!hidden) return;
  hidden = false;
};
/** @fair */
export const stopped = (empty: boolean) => {
  if (recording !== 'stopping') return;
  capturing = false;
  chunks = !empty;
  recording = 'none';
  finish(recordingFailed || !chunks ? 'error' : 'done');
};

export const theMenuNeverCoversAMessage = () => !(open && status !== 'idle');
export const oneExportAtATime = () => jobs === (status === 'busy' ? 1 : 0);
export const nothingRecordsAfterwards = () => status === 'busy' || (recorder === 'inactive' && !capturing && !listening && recording === 'none');
export const noFrozenVideoIsSaved = () => !savedCutShort;

const isOver = () => status !== 'busy';
/** @leadsTo isOver */
export const exporting = () => status === 'busy';
