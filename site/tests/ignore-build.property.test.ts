import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as paths from '../lib/data/paths';

const site = fileURLToPath(new URL('..', import.meta.url));
const repoUrl = new URL('../../', import.meta.url).href;
const { ignoreCommand } = JSON.parse(readFileSync(join(site, 'vercel.json'), 'utf8')) as { ignoreCommand: string };

/** What the site is built from, and what it is not. */
const BUILT_FROM = ['site/app/page.tsx', 'site/lib/deep/x.ts', 'packages/core/src/a.ts', 'packages/viewer/b.ts', 'skill/examples/c.json', 'package.json', 'tsconfig.base.json', 'bun.lock'];
const OTHER = ['README.md', 'docs/notes.md', 'assets/logo.svg', '.github/workflows/ci.yml', 'packages.md'];
const FILES = [...BUILT_FROM, ...OTHER];
/** What random histories seldom hold: each file changed on its own, and a change that counts behind one that doesn't. */
const histories: [string[][]][] = [...FILES.map((f) => [[f]]), [['bun.lock'], ['README.md']]].map((commits) => [commits]);

let repo: string;
let version = 0;
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8' }).trim();
const commit = (files: string[]) => {
  for (const f of files) {
    mkdirSync(join(repo, dirname(f)), { recursive: true });
    writeFileSync(join(repo, f), `${++version}`);
  }
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', 'x');
  return git('rev-parse', 'HEAD');
};
const skipsBuild = (previous: string | undefined) => {
  const { VERCEL_GIT_PREVIOUS_SHA: _, ...env } = process.env;
  const { status } = spawnSync('sh', ['-c', ignoreCommand], { cwd: join(repo, 'site'), env: previous === undefined ? env : { ...env, VERCEL_GIT_PREVIOUS_SHA: previous } });
  expect([0, 1], 'Vercel fails a deployment on any other status').toContain(status);
  return status === 0;
};

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), 'ignore-build-'));
  git('init', '-q');
  cpSync(join(site, 'scripts'), join(repo, 'site/scripts'), { recursive: true });
  commit(FILES);
});
afterAll(() => rmSync(repo, { recursive: true, force: true }));

describe('Vercel’s build skip', () => {
  it('skips only when no commit since the last deploy touched what the site is built from', async () => {
    const files = fc.subarray(FILES, { maxLength: 3 });
    await fc.assert(
      fc.property(fc.array(files, { maxLength: 3 }), (commits) => {
        const deployed = git('rev-parse', 'HEAD');
        commits.forEach(commit);
        expect(skipsBuild(deployed)).toBe(!commits.flat().some((f) => BUILT_FROM.includes(f)));
      }),
      { examples: histories, numRuns: histories.length + 25 },
    );
  }, 30_000);

  it('builds when it has no last deploy to compare with, or one the clone does not have', async () => {
    const absent = fc.oneof(fc.constantFrom(undefined, ''), fc.string({ unit: fc.constantFrom(...'0123456789abcdef'), minLength: 40, maxLength: 40 }));
    await fc.assert(
      fc.property(absent, (previous) => {
        expect(skipsBuild(previous)).toBe(false);
      }),
      { numRuns: 15 },
    );
  }, 30_000);

  it('watches every place the site’s data is read from', () => {
    const watched = /-- (.*?) 2>/.exec(readFileSync(join(site, 'scripts/ignore-build.sh'), 'utf8'))![1]!.split(' ').map((p) => new URL(`${p}`, `${repoUrl}site/`).href);
    for (const [name, url] of Object.entries(paths)) expect(watched.some((w) => url.href.startsWith(w)), name).toBe(true);
  });

  it('stays within the length Vercel accepts for a command', () => {
    const config = JSON.parse(readFileSync(join(site, 'vercel.json'), 'utf8')) as Record<string, unknown>;
    for (const [key, value] of Object.entries(config)) if (key.endsWith('Command')) expect(String(value).length, key).toBeLessThanOrEqual(256);
  });
});
