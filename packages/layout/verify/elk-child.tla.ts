import { runChild } from '../src/elk-io.ts';

// A large layout in a child process, which can fail to start, print nonsense, close its input early or be killed at any
// point, and the clean-up that ends it. The real runChild runs here. Hand-modelled: Node's child events, and
// childElk's set of live children with its dispose (elk.ts).

type Outcome = 'waiting' | 'laid out' | 'failed' | 'settled twice';
type Listener = (...args: never[]) => void;

let child: 'none' | 'running' | 'killed' | 'closed' = 'none';
let printed = '';
let outcome: Outcome = 'waiting';
let live = false;
let disposed = false;
let pipeBroke = false;

const on: { data: Listener; said: Listener; error: Listener; pipe: Listener; close: Listener } = { data: () => {}, said: () => {}, error: () => {}, pipe: () => {}, close: () => {} };
const settle = (next: 'laid out' | 'failed') => {
  outcome = outcome === 'waiting' ? next : 'settled twice';
};
const spawned = {
  stdout: { setEncoding: () => ({ on: (_: 'data', listener: Listener) => void (on.data = listener) }) },
  stderr: { setEncoding: () => ({ on: (_: 'data', listener: Listener) => void (on.said = listener) }) },
  stdin: { on: (_: 'error', listener: Listener) => void (on.pipe = listener), end: () => {} },
  on: (event: 'error' | 'close', listener: Listener) => void (on[event] = listener),
};

export const start = () => {
  if (child !== 'none') return;
  child = 'running';
  live = true;
  runChild(spawned as never, '{}').then(
    () => settle('laid out'),
    () => settle('failed'),
  );
};
export const print = (text: '{}' | '{') => {
  if (child !== 'running' || printed !== '') return;
  printed = text;
  on.data(text as never);
};
export const breakPipe = () => {
  if (child !== 'running' || pipeBroke) return;
  pipeBroke = true;
  on.pipe(new Error('write EPIPE') as never);
};
const close = (code: number | null, signal: string | null) => {
  child = 'closed';
  live = false;
  on.close(code as never, signal as never);
};
export const failToStart = () => {
  if (child !== 'running' || printed !== '') return;
  on.error(new Error('spawn ENOENT') as never);
  close(-2, null);
};
export const finish = (code: 0 | 1) => {
  if (child === 'running') close(code, null);
};
export const dispose = () => {
  if (child === 'none' || disposed) return;
  disposed = true;
  if (live && child === 'running') child = 'killed';
};
/** @fair */
export const die = () => {
  if (child === 'killed') close(null, 'SIGTERM');
};

export const settlesOnce = () => outcome !== 'settled twice';
export const onlyAWholeAnswerIsALayout = () => outcome !== 'laid out' || printed === '{}';
export const aClosedChildHasSettled = () => child !== 'closed' || outcome !== 'waiting';
/** @eventuallyAlways */
export const cleaningUpEndsTheChild = () => !disposed || child === 'closed';
