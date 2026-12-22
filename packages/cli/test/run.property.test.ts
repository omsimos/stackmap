import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { run } from '../src/run';
import { serve } from '../src/serve';

const opened = vi.hoisted(() => vi.fn());
vi.mock('../src/open', () => ({ openInBrowser: opened }));
vi.mock('../src/serve', () => ({ serve: vi.fn() }));
// The build puts the viewer beside the bundle; the sources have none.
const build = vi.hoisted(() => ({ template: true }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return { ...fs, readFileSync: (path: string | URL, encoding: 'utf8') => (build.template && String(path).endsWith('/viewer.html') ? '' : fs.readFileSync(path, encoding)) };
});

const MISSING = join(mkdtempSync(join(tmpdir(), 'stackmap-run-')), 'missing.json');
afterAll(() => rmSync(dirname(MISSING), { recursive: true, force: true }));
const STARTED = 'serve started';
beforeEach(() => {
  build.template = true;
  vi.mocked(serve).mockReset().mockRejectedValue(new Error(STARTED));
});

const VERSION = '1.2.3';
const cli = (argv: string[]) =>
  run(argv, VERSION).catch((e: Error) => {
    expect(e.message).toBe(STARTED);
    return null;
  });
const isUsage = (stderr: string) => stderr.includes('\n\nstackmap 1.2.3: ');

const COMMANDS = ['validate', 'deliver', 'serve', 'view'] as const;
const FLAGS = {
  '--json': { of: 'validate', value: false },
  '--out': { of: 'deliver', value: true },
  '--open': { of: 'deliver', value: false },
  '--port': { of: 'serve', value: true },
  '--watch': { of: 'view', value: false },
  '--print': { of: 'view', value: false },
  '--theme': { of: 'view', value: true },
} as const;
type Flag = keyof typeof FLAGS;
const flags = fc.uniqueArray(fc.constantFrom(...(Object.keys(FLAGS) as Flag[])), { maxLength: 3 });

describe('run', () => {
  it('refuses a flag of another command, or two that contradict, with the usage on stderr, and accepts every other mix', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(...COMMANDS), flags, fc.constantFrom('auto', 'dark', 'light', 'blue', ''), fc.boolean(), async (command, given, theme, fileFirst) => {
        const values: Partial<Record<Flag, string>> = { '--out': 'o.html', '--port': '4400', '--theme': theme };
        const options = given.flatMap((f) => (FLAGS[f].value ? [`${f}=${values[f]}`] : [f]));
        const r = await cli(fileFirst ? [command, MISSING, ...options] : [...options, command, MISSING]);
        const foreign = given.some((f) => FLAGS[f].of !== command);
        const contradicts = given.includes('--print') && (given.includes('--watch') || given.includes('--theme'));
        const badTheme = given.includes('--theme') && !['auto', 'dark', 'light'].includes(theme);
        const refused = foreign || contradicts || badTheme;
        if (r === null) return void expect([command, refused]).toEqual(['serve', false]);
        expect(isUsage(r.stderr)).toBe(refused);
        expect([r.code, r.stdout]).toEqual([2, '']);
        expect(opened).not.toHaveBeenCalled();
      }),
      { numRuns: 400 },
    );
  });

  it('names an unknown command, whatever follows it', async () => {
    const other = fc.oneof(fc.constantFrom('Validate', 'valid', 'open', 'constructor', ''), fc.string({ maxLength: 8 })).filter((w) => !w.startsWith('-') && !['help', ...COMMANDS].includes(w as never));
    await fc.assert(
      fc.asyncProperty(other, fc.array(fc.constantFrom(MISSING, 'x', '--json', '--open'), { maxLength: 3 }), async (command, rest) => {
        const why = command === '' ? 'missing command' : `unknown command "${command}"`;
        expect(await cli([command, ...rest])).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining(`stackmap: ${why}\n\nstackmap 1.2.3: `) });
      }),
    );
  });

  it('says a build without its viewer template is broken, before it reads the diagram', async () => {
    build.template = false;
    for (const command of ['deliver', 'serve'])
      expect(await cli([command, MISSING])).toEqual({ code: 2, stdout: '', stderr: expect.stringMatching(/^stackmap: internal error: viewer template missing \(ENOENT.+\)\n$/) });
  });

  it('serves on the port asked for when it is digits from 0 to 65535, and starts nothing for any other text', async () => {
    const port = fc.oneof(
      fc.integer({ min: 0, max: 65535 }).map(String),
      fc.integer({ min: 65530, max: 70000 }).map(String),
      fc.constantFrom('', ' ', '-1', '0x50', '1e3', '80.0', '+80', ' 80', '٣', 'NaN', '00080'),
      fc.string({ maxLength: 6 }),
    );
    await fc.assert(
      fc.asyncProperty(port, async (text) => {
        vi.mocked(serve).mockClear();
        const r = await cli(['serve', MISSING, `--port=${text}`]);
        const valid = /^[0-9]+$/.test(text) && Number(text) <= 65535;
        expect(vi.mocked(serve).mock.calls.map(([, o]) => o.port)).toEqual(valid ? [Number(text)] : []);
        if (!valid) expect(r).toMatchObject({ code: 2, stdout: '', stderr: expect.stringContaining(`stackmap: --port must be 0-65535, got "${text}"`) });
      }),
      { numRuns: 300 },
    );
  });

  it('answers any arguments with an exit code, and exits 2 with nothing on stdout but for help and version', async () => {
    const word = fc.oneof(
      fc.constantFrom(...COMMANDS, 'help', 'constructor', '--', '-', '-o', '-h', '-v', '--help', '--version', '--nope', '-x', '--port', '--theme', '--json=1', MISSING, ...Object.keys(FLAGS)),
      fc.string({ maxLength: 5 }),
    );
    await fc.assert(
      fc.asyncProperty(fc.array(word, { maxLength: 5 }), async (argv) => {
        const r = await cli(argv);
        if (r === null) return;
        if (r.code === 0) expect(r.stdout === `${VERSION}\n` || r.stdout.startsWith('stackmap 1.2.3: ')).toBe(true);
        else expect([r.code, r.stdout, r.stderr.startsWith('stackmap')]).toEqual([2, '', true]);
        expect(r.stderr).not.toMatch(/\n {4}at /);
      }),
      { numRuns: 400 },
    );
  });
});

describe('the program', () => {
  it('prints a known failure plainly and any other as an internal error, and exits 2', async () => {
    vi.stubGlobal('__STACKMAP_VERSION__', VERSION);
    const { argv, exitCode } = process;
    const message = fc.string({ unit: fc.constantFrom(...'abc :/%'), minLength: 1, maxLength: 20 });
    try {
      await fc.assert(
        fc.asyncProperty(message, fc.boolean(), async (text, known) => {
          vi.resetModules();
          const { CliError: Known } = known ? await import('../src/io') : { CliError: Error };
          vi.mocked((await import('../src/serve')).serve).mockRejectedValue(new Known(text));
          const written = { stdout: '', stderr: '' };
          const spies = (['stdout', 'stderr'] as const).map((stream) => vi.spyOn(process[stream], 'write').mockImplementation((chunk) => ((written[stream] += String(chunk)), true)));
          process.argv = [argv[0]!, 'stackmap', 'serve', MISSING];
          await import('../src/cli').finally(() => spies.forEach((spy) => spy.mockRestore()));
          expect(written).toEqual({ stdout: '', stderr: `stackmap: ${known ? '' : 'internal error: '}${text}\n` });
          expect(process.exitCode).toBe(2);
        }),
        { numRuns: 20 },
      );
    } finally {
      Object.assign(process, { argv, exitCode });
      vi.unstubAllGlobals();
    }
  });
});
