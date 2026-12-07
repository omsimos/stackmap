import { createHash } from 'node:crypto';
import { readFileSync, watch } from 'node:fs';
import { basename, dirname } from 'node:path';
import { CliError } from './io';

const DEBOUNCE_MS = 100;

export interface FileWatch {
  /** settles when the first rebuild has finished */
  ready: Promise<void>;
  /** settles when the rebuild running at the time has finished */
  close(): Promise<void>;
}

/**
 * Runs `rebuild` once now, then after each save that changes the file's bytes: 100 ms debounce, the directory watched
 * (editors save by rename), at most one rebuild queued behind the running one.
 * Throws CliError when the directory can't be watched.
 */
export function watchFile(path: string, rebuild: () => Promise<void>, onError: (e: Error) => void): FileWatch {
  // What the last build read: the watcher also reports saves that change nothing, and a write from just before it started.
  let source = '';
  const fingerprint = () => {
    try {
      return createHash('sha256').update(readFileSync(path)).digest('hex');
    } catch {
      return '';
    }
  };
  const run = async () => {
    source = fingerprint();
    await rebuild();
  };

  // One rebuild waits behind the running one however many saves arrive: only the latest content matters.
  let queued = false;
  let running = Promise.resolve();
  const schedule = () => {
    if (queued) return;
    queued = true;
    running = running
      .then(() => {
        queued = false;
        if (fingerprint() !== source) return run();
      })
      .catch((e: unknown) => onError(new Error(`rebuild failed: ${(e as Error).message}`)));
  };

  // Editors save by writing a temp file and renaming it over the original, so watch the directory.
  // Watching starts before the first build, so a save during that layout is not lost.
  let timer: NodeJS.Timeout | undefined;
  let watcher: ReturnType<typeof watch>;
  try {
    watcher = watch(dirname(path), (_event, name) => {
      if (name !== null && name !== basename(path)) return;
      clearTimeout(timer);
      timer = setTimeout(schedule, DEBOUNCE_MS);
    });
  } catch (e) {
    throw new CliError(`cannot watch ${dirname(path)}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`);
  }
  // e.g. the directory was deleted (EPERM on Windows): report it instead of crashing.
  watcher.on('error', (e) => onError(new Error(`stopped watching: ${e.message}`)));

  running = run().catch((e: unknown) => onError(new Error(`rebuild failed: ${(e as Error).message}`)));
  return {
    ready: running,
    close: () => {
      clearTimeout(timer);
      watcher.close();
      return running;
    },
  };
}
