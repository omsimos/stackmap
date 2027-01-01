import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export class CliError extends Error {}

/** The two versions of a comparison can't be drawn as one, though each is fine by itself. */
export class CompareError extends CliError {}

export const reason = (e: unknown) => (e as NodeJS.ErrnoException).code ?? (e as Error).message;

/** The text of `path`, read `at` another spelling of it if one is given. */
export function readText(path: string, at = path): string {
  try {
    // Editors on Windows like to prepend a BOM; JSON.parse rejects it.
    return readFileSync(at, 'utf8').replace(/^\uFEFF/, '');
  } catch (e) {
    throw new CliError(`cannot read ${path}: ${reason(e)}`);
  }
}

/** Write to a temp file beside `path`, then rename over it: readers never see a partial file. */
export function writeAtomic(path: string, data: string): void {
  // Not `join`: it drops `link/..` as text, where the system follows the link first.
  const tmp = `${dirname(path)}/.stackmap-${randomBytes(4).toString('hex')}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    try {
      writeFileSync(tmp, data);
      renameSync(tmp, path);
    } catch (e) {
      rmSync(tmp, { force: true });
      throw e;
    }
  } catch (e) {
    throw new CliError(`cannot write ${path}: ${reason(e)}`);
  }
}
