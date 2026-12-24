import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { browserCommands, isWsl, openWith, startCommand, type Opener } from '../src/open';

type End = { exit: number } | { signal: 'SIGKILL' } | { error: 'ENOENT' | 'EACCES' } | { throws: 'ENOTDIR' };
/** How each command ends, and after how many ms; one that isn't listed never does. */
const ends = new Map<string, { end: End; after: number }>();
const spawned: { cmd: string; args: string[] }[] = [];
/** where `wslpath -u` says C: is mounted; null when there is no wslpath */
const mount = vi.hoisted(() => ({ root: null as string | null }));

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn((_cmd: string, [to, path]: [string, string]) => {
    if (to !== '-u' || mount.root === null) throw Object.assign(new Error('spawnSync wslpath ENOENT'), { code: 'ENOENT' });
    return `${path.replace('C:', mount.root).replaceAll('\\', '/')}\n`;
  }),
  spawn: vi.fn((cmd: string, args: string[]) => {
    spawned.push({ cmd, args });
    const child = Object.assign(new EventEmitter(), { unref: () => {} });
    const planned = ends.get(cmd);
    if (planned && 'throws' in planned.end) throw Object.assign(new Error(planned.end.throws), { code: planned.end.throws });
    if (planned)
      setTimeout(() => {
        const { end } = planned;
        if ('throws' in end) return;
        if ('error' in end) child.emit('error', Object.assign(new Error(end.error), { code: end.error }));
        else if ('signal' in end) child.emit('exit', null, end.signal);
        else child.emit('exit', end.exit, null);
      }, planned.after);
    return child;
  }),
}));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
async function settle<T>(work: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return work;
}
const reset = () => {
  ends.clear();
  spawned.length = 0;
};

const POWERSHELL_QUOTES = "'‘’‚‛";
/** File paths with the characters shells treat specially. */
const path = fc
  .array(fc.oneof(fc.constantFrom(...'ab /\\.-_()&|<>^!;,=+@#~[]{}$%`"', ...POWERSHELL_QUOTES, '“', '”', '„', 'é', '注'), fc.string({ unit: 'grapheme', minLength: 1, maxLength: 2 })), { minLength: 1, maxLength: 12 })
  .map((parts) => `/d/${parts.join('').replaceAll('\0', '')}.html`);

/** The arguments cmd reads from `line`, or null when part of it would run or expand. */
function cmdArguments(line: string): string[] | null {
  const words = [''];
  let quoted = false;
  for (const c of line) {
    if (c === '%' || (!quoted && '&|<>()^'.includes(c))) return null;
    if (c === '"') quoted = !quoted;
    if (c === ' ' && !quoted) words.push('');
    else words[words.length - 1] += c;
  }
  return quoted ? null : words;
}

/** The value of a PowerShell single-quoted string filling all of `source`, or null when it ends early. */
function powershellString(source: string): string | null {
  if (!POWERSHELL_QUOTES.includes(source[0]!)) return null;
  let value = '';
  for (let i = 1; i < source.length; i++) {
    if (!POWERSHELL_QUOTES.includes(source[i]!)) value += source[i];
    else if (i + 1 < source.length && POWERSHELL_QUOTES.includes(source[i + 1]!)) value += source[++i];
    else return i === source.length - 1 ? value : null;
  }
  return null;
}

describe('browserCommands', () => {
  it('hands cmd a path it reads as one literal argument, or refuses it', async () => {
    await fc.assert(
      fc.property(path, (file) => {
        const commands = browserCommands(file, 'win32');
        if ('refused' in commands) return void expect(file).toMatch(/["%]/);
        expect(commands).toHaveLength(1);
        const { cmd, args } = commands[0]!;
        expect(cmd).toBe('cmd');
        expect(cmdArguments(args.join(' '))).toEqual(['/c', 'start', '""', `"${file}"`]);
      }),
    );
  });

  it('gives each opener the path once, and never as what it could read for an option', async () => {
    const relative = fc.tuple(fc.constantFrom('', '-', '--'), path).map(([dashes, p]) => `${dashes}${p.slice('/d/'.length)}`);
    await fc.assert(
      fc.property(fc.oneof(path, relative), fc.constantFrom(['darwin', false], ['linux', false], ['linux', true]), (file, [platform, wsl]) => {
        const commands = browserCommands(file, platform as NodeJS.Platform, wsl as boolean) as Opener[];
        for (const { args, startFile, windowsFile } of commands) {
          const given = [...args, startFile, windowsFile].filter((a) => a !== undefined && resolve(a) === resolve(file));
          expect(given).toHaveLength(1);
          if (args.includes(given[0]!)) expect(given[0]).not.toMatch(/^-/);
        }
      }),
      { numRuns: 300 },
    );
  });

  it('on WSL, tries the Windows side before xdg-open, and wslview only for a path PowerShell reads literally', async () => {
    await fc.assert(
      fc.property(path, (file) => {
        const names = (browserCommands(file, 'linux', true) as Opener[]).map((c) => c.cmd);
        const literal = !/[$`"“”„]/.test(file) && ![...POWERSHELL_QUOTES].some((q) => file.includes(q));
        expect(names).toEqual([...(literal ? ['wslview'] : []), 'powershell.exe', 'explorer.exe', 'xdg-open']);
      }),
    );
  });

  it('on WSL, finds PowerShell and Explorer wherever Windows is mounted, and under /mnt/c when nothing says where', async () => {
    const root = fc.option(fc.array(fc.string({ unit: fc.constantFrom(...'abc-_ .'), minLength: 1, maxLength: 5 }), { maxLength: 3 }).map((parts) => `/${[...parts, 'c'].join('/')}`), { nil: null });
    await fc.assert(
      fc.property(root, (at) => {
        mount.root = at;
        const found = (browserCommands('/d/a.html', 'linux', true) as Opener[]).flatMap((c) => (c.orAt ? [`${c.cmd} ${c.orAt()}`] : []));
        const windows = `${at ?? '/mnt/c'}/Windows`;
        expect(found).toEqual([`powershell.exe ${windows}/System32/WindowsPowerShell/v1.0/powershell.exe`, `explorer.exe ${windows}/explorer.exe`]);
      }),
    );
  });

  it('reports an opener that fails within 15 s, wherever its exit is the only sign that nothing opened', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom(['darwin', false], ['linux', true]), fc.integer({ min: 0, max: 14_999 }), fc.integer({ min: 1, max: 255 }), async ([platform, wsl], after, exit) => {
        const commands = (browserCommands('/d/a.html', platform as NodeJS.Platform, wsl as boolean) as Opener[]).filter((c) => c.cmd !== 'xdg-open' && !c.blind);
        for (const { startFile: _, ...opener } of commands) {
          reset();
          ends.set(opener.cmd, { end: { exit }, after });
          expect(await settle(openWith([opener]))).toBe(`${opener.cmd} exited with ${exit}`);
        }
      }),
    );
  });
});

describe('startCommand', () => {
  it('is one PowerShell string literal holding exactly the path', async () => {
    await fc.assert(
      fc.property(path, (file) => {
        const [, literal] = /^Start-Process -FilePath ([\s\S]*)$/.exec(startCommand(file))!;
        expect(powershellString(literal!)).toBe(file);
      }),
      { numRuns: 500 },
    );
  });
});

describe('isWsl', () => {
  it('needs a WSL variable, or a WSL kernel with the Windows interop registered', () => {
    const kernels = ['Linux version 5.15.167.4-microsoft-standard-WSL2', 'Linux version 4.4.0-Microsoft', 'Linux version 6.8.0-generic', null];
    for (const env of [{}, { WSL_DISTRO_NAME: 'Ubuntu' }, { WSL_INTEROP: '/run/WSL/1' }, { WSL_DISTRO_NAME: '' }])
      for (const kernel of kernels)
        for (const interop of [[], ['WSLInterop'], ['WSLInterop-late']]) {
          const read = () => {
            if (kernel === null) throw new Error('ENOENT');
            return kernel;
          };
          const variable = Object.values(env).some(Boolean);
          const registered = /microsoft/i.test(kernel ?? '') && interop.length > 0;
          expect(isWsl(env, read, (p) => interop.some((name) => p.endsWith(`/${name}`)))).toBe(variable || registered);
        }
  });
});

describe('openWith', () => {
  const ending = fc.oneof(
    fc.record({ exit: fc.constantFrom(0, 1, 2, 255) }),
    fc.constant({ signal: 'SIGKILL' as const }),
    fc.record({ error: fc.constantFrom('ENOENT' as const, 'EACCES' as const) }),
    fc.constant({ throws: 'ENOTDIR' as const }),
  );
  const waits = [100, 3000, 15_000];
  const after = fc.oneof(fc.constantFrom(0, ...waits.flatMap((ms) => [ms - 1, ms, ms + 1])), fc.nat(20_000));
  const planned = fc.option(fc.record({ end: ending, after }), { nil: undefined });
  const opener = fc.record({ first: planned, elsewhere: fc.option(planned, { nil: null }), blind: fc.boolean(), wait: fc.constantFrom(undefined, 100, 15_000) });

  it('tries openers in order until one hands the file off, and otherwise says why each one failed', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(opener, { maxLength: 4, size: 'max' }), async (plan) => {
        reset();
        const openers = plan.map(({ first, elsewhere, blind, wait }, i): Opener => {
          if (first) ends.set(`cmd${i}`, first);
          if (elsewhere) ends.set(`at${i}`, elsewhere);
          return { cmd: `cmd${i}`, args: [`${i}`], ...(blind ? { blind: true as const } : {}), ...(wait === undefined ? {} : { wait }), ...(elsewhere === null ? {} : { orAt: () => `at${i}` }) };
        });
        const failure = (run: { end: End; after: number } | undefined, blind: boolean, wait = 3000): string | null => {
          if (!run) return null;
          if ('throws' in run.end) return `failed (${run.end.throws})`;
          if (run.after > wait) return null;
          if ('error' in run.end) return run.end.error === 'ENOENT' ? 'not found' : `failed (${run.end.error})`;
          if (blind) return null;
          if ('signal' in run.end) return `was killed by ${run.end.signal}`;
          return run.end.exit ? `exited with ${run.end.exit}` : null;
        };
        const tried: string[] = [];
        const failures: string[] = [];
        let opened = false;
        for (const [i, { first, elsewhere, blind, wait }] of plan.entries()) {
          tried.push(`cmd${i}`);
          let why = failure(first, blind, wait);
          if (why === 'not found' && elsewhere !== null) {
            tried.push(`at${i}`);
            why = failure(elsewhere, blind, wait);
          }
          if ((opened = why === null)) break;
          failures.push(`cmd${i} ${why}`);
        }
        expect(await settle(openWith(openers))).toBe(opened ? null : failures.join('; '));
        expect(spawned.map((s) => s.cmd)).toEqual(tried);
      }),
      { numRuns: 300 },
    );
  });

  it('goes on to the next opener when the Windows path cannot be had, and says why', async () => {
    await fc.assert(
      fc.asyncProperty(fc.constantFrom('ENOENT', 'EACCES', undefined), fc.constantFrom('startFile', 'windowsFile'), fc.boolean(), async (code, as, opens) => {
        reset();
        ends.set('last', { end: { exit: opens ? 0 : 3 }, after: 0 });
        const windowsPath = () => {
          throw Object.assign(new Error('wslpath'), { code });
        };
        const why = await settle(openWith([{ cmd: 'windows', args: [], [as]: '/d/a.html' }, { cmd: 'last', args: [] }], windowsPath));
        expect(why).toBe(opens ? null : `${code === 'ENOENT' ? 'wslpath not found' : "wslpath couldn't convert the path"}; last exited with 3`);
        expect(spawned.map((s) => s.cmd)).toEqual(['last']);
      }),
    );
  });

  it('gives PowerShell the converted path as an encoded command, and any other Windows opener the path itself', async () => {
    await fc.assert(
      fc.asyncProperty(path, fc.boolean(), async (file, encoded) => {
        reset();
        const windowsPath = (p: string) => `W:${p}`;
        await settle(openWith([{ cmd: 'opener', args: ['-x'], ...(encoded ? { startFile: file } : { windowsFile: file }) }], windowsPath));
        const [flag, given] = spawned[0]!.args as [string, string];
        const want = windowsPath(resolve(file));
        expect(flag).toBe('-x');
        expect(encoded ? Buffer.from(given, 'base64').toString('utf16le') : given).toBe(encoded ? startCommand(want) : want);
      }),
    );
  });
});
