import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { EventEmitter } from 'node:events';

/** What threadElk needs from a worker thread: enough to fake in a test. */
interface ThreadLike extends Pick<EventEmitter, 'on'> {
  postMessage(msg: unknown): void;
  terminate(): unknown;
}

/** elkjs's worker port over a thread; a thread that dies or exits fails what it was asked instead of hanging. */
export function threadPort(thread: ThreadLike) {
  const pending = new Set<number>();
  const port = {
    onmessage: null as ((answer: { data: unknown }) => void) | null,
    postMessage(msg: { id: number }) {
      pending.add(msg.id);
      thread.postMessage(msg);
    },
    terminate: () => void thread.terminate(),
  };
  thread.on('message', (data: { id: number; error?: { message: string } }) => {
    pending.delete(data.id);
    port.onmessage?.({ data: data.error ? { ...data, error: new Error(data.error.message) } : data });
  });
  const fail = (error: Error) => {
    for (const id of pending) port.onmessage?.({ data: { id, error } });
    pending.clear();
  };
  thread.on('error', fail);
  // An exit (terminate, process.exit, some resource limits) can come without an 'error'.
  thread.on('exit', (code: number) => fail(new Error(`ELK thread stopped (exit code ${code})`)));
  return port;
}

/** Sends `input` to a child ELK and resolves its JSON answer; every way the child can fail rejects, once. */
export function runChild<T>(child: ChildProcessWithoutNullStreams, input: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let out = '';
    let err = '';
    child.stdout.on('data', (c: Buffer) => (out += c));
    child.stderr.on('data', (c: Buffer) => (err += c));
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
