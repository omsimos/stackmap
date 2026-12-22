import { threadPort } from '../src/elk-io.ts';

// A large layout on its own thread, which can refuse a graph, die or be stopped at any point: elkjs's register
// message, the run that measures the diagram, and the wrapped run that follows it. The real threadPort runs here.
// Hand-modelled: elkjs's PromisedWorker (`ask`, `receive`), layoutDiagram's order of runs, and Node's worker events.

type Message = { id: number; error?: { message: string } };
type Fate = 'unasked' | 'waiting' | 'done' | 'failed' | 'settled twice';
const REGISTER = 0;
const MEASURE = 1;
const WRAP = 2;

let thread: 'running' | 'stopping' | 'gone' = 'running';
let inbox: number[] = [];
/** answers PromisedWorker holds until its setTimeout fires */
let held: { id: number; failed: boolean }[] = [];
let fates: Fate[] = ['unasked', 'unasked', 'unasked'];
let disposed = false;

const on: { message: (m: Message) => void; error: (e: Error) => void; exit: (code: number) => void } = { message: () => {}, error: () => {}, exit: () => {} };
const port = threadPort({
  on(event: 'message' | 'error' | 'exit', listener: never) {
    on[event] = listener;
    return this;
  },
  postMessage(msg: { id: number }) {
    if (thread === 'running') inbox = [...inbox, msg.id];
  },
  terminate() {
    if (thread === 'running') thread = 'stopping';
  },
} as never);
port.onmessage = ({ data }) => {
  const { id, error } = data as Message;
  held = [...held, { id, failed: error !== undefined }];
};

const ask = (id: number) => {
  fates = fates.map((f, i) => (i === id ? 'waiting' : f));
  port.postMessage({ id, cmd: id === REGISTER ? 'register' : 'layout' });
};
export const start = () => {
  if (fates[REGISTER] !== 'unasked') return;
  ask(REGISTER);
  ask(MEASURE);
};
export const wrap = () => {
  if (disposed || fates[MEASURE] !== 'done' || fates[WRAP] !== 'unasked') return;
  ask(WRAP);
};
export const dispose = () => {
  const measured = fates[MEASURE] === 'done' && fates[WRAP] === 'unasked';
  if (disposed || !(measured || fates[MEASURE] === 'failed' || fates[WRAP] === 'failed' || fates[WRAP] === 'done')) return;
  disposed = true;
  port.terminate();
};

const takeNext = () => {
  const id = inbox[0]!;
  inbox = inbox.slice(1);
  return id;
};
/** @fair */
export const answer = () => {
  if (thread !== 'running' || inbox.length === 0) return;
  on.message({ id: takeNext() });
};
export const refuse = () => {
  if (thread !== 'running' || inbox.length === 0) return;
  on.message({ id: takeNext(), error: { message: 'unsupported graph' } });
};
export const crash = () => {
  if (thread !== 'running') return;
  thread = 'stopping';
  on.error(new Error('out of memory'));
};
export const exitSilently = () => {
  if (thread !== 'running') return;
  thread = 'stopping';
};
/** @fair */
export const exit = () => {
  if (thread !== 'stopping') return;
  thread = 'gone';
  on.exit(1);
};
/** @fair */
export const receive = () => {
  const [next, ...rest] = held;
  if (next === undefined) return;
  held = rest;
  fates = fates.map((f, i) => (i !== next.id ? f : f !== 'waiting' ? 'settled twice' : next.failed ? 'failed' : 'done'));
};

export const noRequestSettlesTwice = () => !fates.includes('settled twice');
export const nothingIsAnsweredUnasked = () => held.every((a) => fates[a.id] !== 'unasked');
/** elkjs has no handler for a registration that fails, so Node would end the process. */
export const noRegistrationFails = () => fates[REGISTER] !== 'failed';
/** @eventuallyAlways */
export const everyRequestSettles = () => fates.every((f) => f !== 'waiting');
