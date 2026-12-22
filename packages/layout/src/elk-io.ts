import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { EventEmitter } from 'node:events';

/** What threadElk needs from a worker thread: enough to fake in a test. */
interface ThreadLike extends Pick<EventEmitter, 'on'> {
  postMessage(msg: unknown): void;
  terminate(): unknown;
}

/** elkjs's worker port over a thread; one that dies or exits fails what it is asked, before and after, instead of hanging. */
export function threadPort(thread: ThreadLike) {
  const pending = new Set<number>();
  let registration: number | undefined;
  let stopped: Error | undefined;
  const port = {
    onmessage: null as ((answer: { data: unknown }) => void) | null,
    postMessage(msg: { id: number; cmd?: string }) {
      if (msg.cmd === 'register') registration = msg.id;
      pending.add(msg.id);
      if (stopped) stop(stopped);
      else thread.postMessage(msg);
    },
    terminate: () => void thread.terminate(),
  };
  const answer = (data: { id: number; error?: Error }) => {
    pending.delete(data.id);
    // elkjs leaves a failed registration unhandled, which ends the process. The layouts asked for next fail by themselves.
    port.onmessage?.({ data: data.id === registration ? { id: data.id } : data });
  };
  const stop = (error: Error) => {
    stopped ??= error;
    for (const id of pending) answer({ id, error: stopped });
  };
  thread.on('message', (data: { id: number; error?: { message: string } }) => answer({ ...data, error: data.error && new Error(data.error.message) }));
  thread.on('error', stop);
  // An exit (terminate, process.exit, some resource limits) can come without an 'error'.
  thread.on('exit', (code: number) => stop(new Error(`ELK thread stopped (exit code ${code})`)));
  return port;
}

/** Sends `input` to a child ELK and resolves its JSON answer; every way the child can fail rejects, once. */
export function runChild<T>(child: ChildProcessWithoutNullStreams, input: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout.setEncoding('utf8').on('data', (text: string) => (out += text));
    child.stderr.setEncoding('utf8').on('data', (text: string) => (err += text));
    child.on('error', reject);
    // EPIPE when the child dies before reading its input: 'close' reports why.
    child.stdin.on('error', () => {});
    child.on('close', (code, signal) => {
      if (code === 0) {
        try {
          resolve(JSON.parse(out) as T);
        } catch (e) {
          reject(new Error(`ELK answered with invalid JSON: ${(e as Error).message}`));
        }
      } else {
        reject(new Error(err.trim() || (signal ? `ELK was killed by ${signal}` : `ELK exited with code ${code}`)));
      }
    });
    child.stdin.end(input);
  });
}
