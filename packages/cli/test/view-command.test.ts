import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GALLERY } from '@stackmap/core/gallery';
import { commerceApi } from '@stackmap/core/samples';
import { run } from '../src/run';
import { CONTROL, hostile } from './view/hostile';
import { node24 } from './view/node24';

type ViewModule = typeof import('../src/view/index');
type ViewOptions = import('../src/view/index').ViewOptions;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stackmap-view-'));
});
const file = (name: string, content: unknown) => {
  const p = join(dir, name);
  writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content));
  return p;
};
const broken = { ...commerceApi, edges: [...commerceApi.edges, { id: 'dangling', from: 'edge', to: 'nowhere' }] };
const cli = (...argv: string[]) => run(argv, '0.0.0');
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const watches = () => process.getActiveResourcesInfo().filter((r) => r === 'FSEventWrap').length;

describe('view usage', () => {
  it('rejects flags that do not apply', async () => {
    const f = file('d.json', commerceApi);
    const cases: [string[], string][] = [
      [['view', f, '--port', '1'], '--port applies to serve'],
      [['view', f, '--open'], '--open applies to deliver'],
      [['view', f, '-o', join(dir, 'd.html')], '-o/--out applies to deliver, not view'],
      [['view', f, '--json'], '--json applies to validate, not view'],
      [['view', f, '--print', '--watch'], '--watch applies to the interactive view, not --print'],
      [['view', f, '--print', '--theme', 'auto'], '--theme applies to the interactive view, not --print'],
      [['view', f, '--theme', 'blue'], '--theme must be auto|dark|light, got "blue"'],
      [['serve', f, '--print'], '--print applies to view'],
      [['validate', f, '--watch'], '--watch applies to view'],
      [['deliver', f, '--theme', 'light'], '--theme applies to view'],
    ];
    for (const [argv, message] of cases) {
      const r = await cli(...argv);
      expect(r.code, argv.join(' ')).toBe(2);
      expect(r.stderr.startsWith(`stackmap: ${message}\n\nstackmap 0.0.0: `), r.stderr.split('\n')[0]).toBe(true);
    }
  });

  it('lists view and its options in the help', async () => {
    const { stdout } = await cli('--help');
    expect(stdout).toContain(
      '  stackmap view     <diagram.json> [--watch] [--print] [--theme auto|dark|light]\n' +
        '                                                 explore the diagram in the terminal (Node 24+)\n',
    );
    expect(stdout).toContain('  --print        write the diagram as plain text and exit (view)\n');
  });

  it('exits 1 with diagnostics for an invalid file', async () => {
    const f = file('d.json', broken);
    const r = await cli('view', f, '--print');
    expect(r.code).toBe(1);
    expect(r.stdout).toContain('error  refs/unknown-node  /edges/9/to');
    expect(r).toEqual(await cli('validate', f));
  });

  it('exits 2 without a stack trace when the file cannot be read', async () => {
    const r = await cli('view', join(dir, 'missing.json'), '--print');
    expect(r.code).toBe(2);
    expect(r.stderr).toMatch(/^stackmap: cannot read .+\n$/);
  });

  it('leaves an invalid file to the watcher under --watch', async () => {
    const r = await cli('view', file('d.json', broken), '--watch');
    expect(r.code).toBe(2);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/^stackmap view needs (Node 24 or later|a terminal)/);
  });
});

describe.skipIf(!node24)('view', () => {
  let view: ViewModule;
  let createTestApp: typeof import('tui').createTestApp;
  beforeAll(async () => {
    view = await import('../src/view/index');
    ({ createTestApp } = await import('tui'));
  });
  const snapshot = (name: string) => readFileSync(new URL(`./view/__snapshots__/${name}.txt`, import.meta.url), 'utf8');
  const options = (overrides: Partial<ViewOptions>): ViewOptions => ({
    watch: false,
    print: false,
    theme: 'dark',
    stdin: process.stdin,
    stdout: process.stdout,
    env: {},
    motion: false,
    ...overrides,
  });

  /** A headless runner standing in for runApp: `stop` settles `done` with 0, as stopping the real app does. */
  function headless() {
    let app: ReturnType<typeof createTestApp> | undefined;
    let settle: (code: number) => void = () => {};
    const done = new Promise<number>((resolve) => (settle = resolve));
    const runner: ViewOptions['runner'] = (o) => {
      app = createTestApp({ ...o, columns: 120, rows: 32 });
      return { redraw: () => app!.frame.redraw(), stop: () => settle(0), done: () => done };
    };
    const screen = () => app?.screen() ?? [];
    const shows = (text: string) => vi.waitFor(() => expect(screen().join('\n')).toContain(text), { timeout: 8000, interval: 50 });
    return { runner, screen, shows, press: (key: string) => app!.press(key) };
  }

  /** Saves `content` over `f` until the screen shows `text`: macOS can drop an event for a change right after the watch started. */
  async function saveUntilShown(ui: ReturnType<typeof headless>, f: string, content: unknown, text: string) {
    const deadline = Date.now() + 8000;
    while (!ui.screen().join('\n').includes(text)) {
      if (Date.now() > deadline) throw new Error(`no "${text}" on screen after 8 s of saves`);
      writeFileSync(f, JSON.stringify(content));
      await pause(250);
    }
  }

  it('prints a diagram as text', async () => {
    const r = await view.viewCommand(file('d.json', commerceApi), commerceApi, options({ print: true }));
    expect(r).toEqual({ code: 0, stdout: snapshot('commerce-api'), stderr: '' });
  });

  it('prints through the CLI', async () => {
    expect(await cli('view', file('d.json', commerceApi), '--print')).toEqual({ code: 0, stdout: snapshot('commerce-api'), stderr: '' });
  });

  it('prints a hostile diagram without its control characters', async () => {
    const r = await cli('view', file('d.json', hostile(commerceApi)), '--print');
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('\uFFFD');
    expect(r.stdout.replaceAll('\n', '')).not.toMatch(CONTROL);
  });

  it('refuses a lane kind', async () => {
    const r = await cli('view', file('d.json', GALLERY['release-delivery']), '--print');
    expect(r).toEqual({ code: 2, stdout: '', stderr: "stackmap view doesn't draw workflow diagrams yet. stackmap serve shows it in a browser.\n" });
  });

  it('shows the diagram, and quits with code 0', async () => {
    const ui = headless();
    const result = view.viewCommand(file('d.json', commerceApi), commerceApi, options({ runner: ui.runner }));
    await ui.shows('Commerce API');
    ui.press('q');
    expect(await result).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('zooms out to titles only with -, and back in with =', async () => {
    const ui = headless();
    const result = view.viewCommand(file('d.json', commerceApi), commerceApi, options({ runner: ui.runner }));
    await ui.shows('Public routing');
    ui.press('-');
    await vi.waitFor(() => expect(ui.screen().join('\n')).not.toContain('Public routing'), { timeout: 8000, interval: 50 });
    expect(ui.screen().join('\n')).toContain('OpenShip Edge');
    ui.press('=');
    await ui.shows('Public routing');
    ui.press('q');
    expect(await result).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('keeps the last good map when a watched file is deleted', async () => {
    const ui = headless();
    const f = file('d.json', commerceApi);
    const result = view.viewCommand(f, null, options({ watch: true, runner: ui.runner }));
    await ui.shows('Commerce API');
    await saveUntilShown(ui, f, { ...commerceApi, title: 'Retitled API' }, 'Retitled API');
    // The inspector lists the selected card's rows, which the map leaves out.
    expect(ui.screen().join('\n')).not.toContain('Load balancing');
    ui.press('tab');
    await ui.shows('Load balancing');
    unlinkSync(f);
    await ui.shows(`cannot read ${f}`.slice(0, 40));
    expect(ui.screen()[0]).toContain('Retitled API');
    expect(ui.screen().join('\n')).toContain('Load balancing');
    ui.press('q');
    expect(await result).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('stops watching when the app fails to start', async () => {
    const before = watches();
    const runner: ViewOptions['runner'] = () => {
      throw new Error('no terminal');
    };
    await expect(view.viewCommand(file('d.json', commerceApi), null, options({ watch: true, runner }))).rejects.toThrow('no terminal');
    await vi.waitFor(() => expect(watches()).toBeLessThanOrEqual(before), { timeout: 2000, interval: 20 });
  });

  it('announces a large layout before printing it', async () => {
    const nodes = Array.from({ length: 61 }, (_, i) => ({ id: `n${i}`, type: 'service' as const, card: { title: `n${i}` } }));
    const large = { kind: 'architecture' as const, title: 'Large', nodes, edges: [] };
    const progress = vi.fn();
    await view.viewCommand(file('d.json', large), large, options({ print: true, progress }));
    expect(progress.mock.calls).toEqual([['laying out 61 nodes and 0 connections; a diagram this size can take a while']]);
    progress.mockClear();
    await view.viewCommand(file('d.json', commerceApi), commerceApi, options({ print: true, progress }));
    expect(progress).not.toHaveBeenCalled();
  });

  it('opens on an invalid watched file with its first diagnostic in the footer', async () => {
    const ui = headless();
    const result = view.viewCommand(file('d.json', broken), null, options({ watch: true, runner: ui.runner }));
    await ui.shows('refs/unknown-node');
    expect(ui.screen().at(-1)).toMatch(/error {2}refs\/unknown-node {2}\/edges\/9\/to · Unknown node "nowhere"/);
    ui.press('q');
    expect(await result).toEqual({ code: 0, stdout: '', stderr: '' });
  });

  it('names a lane kind in the footer under --watch', async () => {
    const ui = headless();
    const result = view.viewCommand(file('d.json', GALLERY['release-delivery']), null, options({ watch: true, runner: ui.runner }));
    await ui.shows("doesn't draw workflow diagrams yet");
    ui.press('q');
    await result;
  });
});
