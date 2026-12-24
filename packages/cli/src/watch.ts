import { watch } from 'node:fs';
import { basename, dirname, parse } from 'node:path';
import { CliError, readText, reason } from './io';

const DEBOUNCE_MS = 100;
const POLL_MS = 500;

export interface FileWatch {
  /** settles when the first rebuild has finished */
  ready: Promise<void>;
  /** settles when the rebuild running at the time has finished */
  close(): Promise<void>;
}

/**
 * A relative path leads nowhere once the working directory is deleted, even if it is made again. Not `resolve`: it drops
 * `link/..` as text, where the system follows the link first.
 */
function absolute(path: string): string {
  try {
    return parse(path).root ? path : `${process.cwd()}/${path}`;
  } catch {
    return path;
  }
}

/**
 * Runs `rebuild` once now, then after each save that changes the file's text: 100 ms debounce, the directory watched
 * (editors save by rename), at most one rebuild queued behind the running one. `read` gives the text to build, or throws
 * why there is none.
 * Throws CliError when the directory can't be watched.
 */
export function watchFile(path: string, rebuild: (read: () => string) => Promise<void>, onError: (e: Error) => void): FileWatch {
  const at = absolute(path);
  /** The file as it is now. A build gets the one it was compared with: a second read could find other text. */
  const look = () => {
    try {
      const text = readText(path, at);
      return { text, read: () => text };
    } catch (e) {
      const read = () => {
        throw e;
      };
      return { text: null, read };
    }
  };
  // The watcher also reports saves that change nothing, and a write from just before it started.
  let built: string | null = null;
  const run = async ({ text, read }: ReturnType<typeof look>) => {
    built = text;
    await rebuild(read);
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
        const now = look();
        if (now.text !== built) return run(now);
      })
      .catch((e: unknown) => onError(new Error(`rebuild failed: ${(e as Error).message}`)));
  };

  // Editors save by writing a temp file and renaming it over the original, so watch the directory.
  // Watching starts before the first build, so a save during that layout is not lost.
  let timer: NodeJS.Timeout | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(schedule, DEBOUNCE_MS);
  };
  let watcher: ReturnType<typeof watch>;
  try {
    watcher = watch(dirname(path), (_event, name) => {
      if (name === null || name === basename(path)) changed();
    });
  } catch (e) {
    throw new CliError(`cannot watch ${dirname(path)}: ${reason(e)}`);
  }
  // e.g. the directory was deleted (EPERM on Windows): polling goes on.
  watcher.on('error', () => {});
  // The directory's watcher misses a save through a link, in a directory that took its place, or, where the disk ignores
  // case, to a name in another case than `path`.
  const poll = setInterval(() => {
    if (look().text !== built) changed();
  }, POLL_MS);

  running = run(look()).catch((e: unknown) => onError(new Error(`rebuild failed: ${(e as Error).message}`)));
  return {
    ready: running,
    close: () => {
      clearTimeout(timer);
      watcher.close();
      clearInterval(poll);
      return running;
    },
  };
}
