import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as fc from 'fast-check';
import { afterAll, beforeAll, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const PIN = /@omsimos\/stackmap@[0-9][\w.-]*/g;
const VERSIONED = ['packages/cli/package.json', 'bun.lock', 'skill/SKILL.md'];

let copy: string;
let files: string[];
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const read = (path: string) => readFileSync(join(copy, path), 'utf8');
const setVersion = (version: string) => execFileSync(process.execPath, ['scripts/set-version.mjs', version], { cwd: copy, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

beforeAll(() => {
  copy = mkdtempSync(join(tmpdir(), 'stackmap-version-'));
  const pinned = git(ROOT, 'grep', '-lE', '@omsimos/stackmap@[0-9]', '--', ':!bun.lock').split('\n').filter(Boolean);
  files = [...new Set([...pinned, ...VERSIONED])];
  for (const path of [...files, 'scripts/set-version.mjs']) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    cpSync(join(ROOT, path), join(copy, path));
  }
  git(copy, 'init', '-q');
  git(copy, 'add', '-A');
});
afterAll(() => {
  rmSync(copy, { recursive: true, force: true });
});

const number = fc.nat(40);
const prerelease = fc.option(fc.tuple(fc.constantFrom('beta', 'rc', 'x-y'), number).map(([tag, n]) => `-${tag}.${n}`), { nil: '' });
const version = fc.tuple(number, number, number, prerelease).map(([a, b, c, pre]) => `${a}.${b}.${c}${pre}`);

it('sets every pin to the release version, whatever was set before, and setting the first one again restores every file', async () => {
  const original = (JSON.parse(read('packages/cli/package.json')) as { version: string }).version;
  const before = files.map(read);
  await fc.assert(
    fc.property(fc.array(version, { minLength: 1, maxLength: 2 }), (versions) => {
      for (const v of versions) setVersion(v);
      const last = versions.at(-1)!;
      expect(JSON.parse(read('packages/cli/package.json'))).toMatchObject({ name: '@omsimos/stackmap', version: last });
      expect(read('bun.lock')).toMatch(new RegExp(`"name": "@omsimos/stackmap",\\s*"version": "${last.replaceAll('.', '\\.')}"`));
      expect(read('skill/SKILL.md')).toContain(`version: "${last}"`);
      for (const path of files) for (const [pin] of read(path).matchAll(PIN)) expect(pin, path).toBe(`@omsimos/stackmap@${last}`);
      expect(setVersion(last)).toBe(`stackmap ${last}: already set\n`);
      setVersion(original);
      expect(files.map(read)).toEqual(before);
    }),
    { numRuns: 8 },
  );
});

it('changes nothing for a version that is not one', async () => {
  const before = files.map(read);
  await fc.assert(
    fc.property(fc.oneof(fc.constantFrom('', '1.2', 'v1.2.3', '1.2.3 ', '1.2.3-', '1.2.3+b', '1.2.3\n4'), fc.string({ maxLength: 6 }).filter((s) => !s.includes('\0') && !/^\d+\.\d+\.\d+/.test(s) && !s.startsWith('-'))), (bad) => {
      expect(() => setVersion(bad)).toThrow();
      expect(files.map(read)).toEqual(before);
    }),
    { numRuns: 12 },
  );
});
