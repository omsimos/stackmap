import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { DiagramDraft, ThemeName } from '@stackmap/core';
import { GALLERY } from '@stackmap/core/gallery';
import { commerceApi } from '@stackmap/core/samples';
import { layoutCells, type TextMetrics } from '@stackmap/layout';
import { paletteFor } from '../../src/view/palette';
import { IDLE_MS } from '../../src/view/traffic';
import { CONTROL, hostile, OSC52, OSC52_SHOWN } from './hostile';
import { node24 } from './node24';

type ViewModule = typeof import('../../src/view/app');
type TestApp = ReturnType<typeof import('tui').createTestApp>;

const deployment = GALLERY['production-deployment'] as DiagramDraft;
// The map's window: the screen less the header, the map's frame and its padding and, at 100 columns or more, the
// inspector and its gap. It starts at MAP.x, MAP.y.
const MAP = { x: 3, y: 3 } as const;
const viewport = (columns: number, rows: number) => ({ columns: columns - (columns >= 100 ? 41 : 0) - 6, rows: rows - 5 });
/** The camera's last column or row: half a window past the map's end when the map overflows the window. */
const farthest = (size: number, view: number) => (size > view ? size - view + Math.floor(view / 2) : 0);
/** The shortcuts cut into a border row, as `┐trace┌` or `┘tab select└`. */
const notched = (row: string) => [...row.matchAll(/[┐┘]([^┐┘┌└]+)[┌└]/g)].map((m) => m[1]!);

function at(app: TestApp, text: string): { x: number; y: number } | null {
  const rows = app.screen();
  for (let y = 0; y < rows.length; y++) {
    const x = rows[y]!.indexOf(text);
    if (x >= 0) return { x, y };
  }
  return null;
}

describe.skipIf(!node24)('view app', () => {
  let view: ViewModule;
  let createTestApp: typeof import('tui').createTestApp;
  let metrics: TextMetrics;
  beforeAll(async () => {
    view = await import('../../src/view/app');
    ({ createTestApp } = await import('tui'));
    ({ tuiMetrics: metrics } = await import('../../src/view/metrics'));
  });

  function start(size = { columns: 120, rows: 32 }, theme: ThemeName = 'dark', motion = false) {
    const quit = vi.fn();
    const viewApp = view.createViewApp({ theme, metrics, quit, motion });
    const app = createTestApp({ ...size, mouse: true, view: viewApp.view, keys: viewApp.keys, theme: viewApp.theme });
    return { app, viewApp, quit };
  }

  async function open(draft: DiagramDraft, size = { columns: 120, rows: 32 }, theme: ThemeName = 'dark', motion = false) {
    const started = start(size, theme, motion);
    const layout = await layoutCells(draft, metrics);
    started.viewApp.show(layout);
    started.app.frame.redraw();
    return { ...started, layout };
  }

  it('shows stackmap and an empty map before a diagram arrives', () => {
    const { app, viewApp } = start();
    app.press('tab');
    app.press('t');
    expect(app.screen()[0]).toContain('stackmap');
    const map = viewport(120, 32);
    expect(app.screen().slice(MAP.y, MAP.y + map.rows).every((row) => row.slice(MAP.x, MAP.x + map.columns).trim() === '')).toBe(true);
    expect(viewApp.snapshot().selected).toBeNull();
  });

  it('shows the title and kind', async () => {
    const { app } = await open(commerceApi);
    expect(app.screen()[0]).toContain(commerceApi.title);
    expect(app.screen()[0]).toContain(commerceApi.kind);
  });

  it('selects in draft order with Tab and Shift+Tab', async () => {
    const forward = await open(commerceApi);
    forward.app.press('tab');
    expect(forward.viewApp.snapshot().selected).toBe(commerceApi.nodes[0]!.id);
    forward.app.press('tab');
    expect(forward.viewApp.snapshot().selected).toBe(commerceApi.nodes[1]!.id);
    const back = await open(commerceApi);
    back.app.press('shift+tab');
    expect(back.viewApp.snapshot().selected).toBe(commerceApi.nodes.at(-1)!.id);
  });

  it('reveals a selected card that is off screen', async () => {
    const { app, viewApp, layout } = await open(deployment, { columns: 80, rows: 24 });
    const window = viewport(80, 24);
    const offScreen = (id: string | null) => !!id && layout.nodes[id]!.x + layout.nodes[id]!.w > 80;
    for (let i = 0; i < deployment.nodes.length && !offScreen(viewApp.snapshot().selected); i++) app.press('tab');
    const { selected, camera } = viewApp.snapshot();
    expect(offScreen(selected)).toBe(true);
    const card = layout.nodes[selected!]!;
    expect(card.x).toBeGreaterThanOrEqual(camera.x);
    expect(card.x + card.w).toBeLessThanOrEqual(camera.x + window.columns);
    expect(card.y).toBeGreaterThanOrEqual(camera.y);
    expect(card.y + card.h).toBeLessThanOrEqual(camera.y + window.rows);
  });

  it('traces with t', async () => {
    const { app, viewApp } = await open(commerceApi);
    app.press('tab');
    expect(notched(app.screen()[1]!)).not.toContain('trace ●');
    app.press('t');
    expect(viewApp.snapshot().trace).toBe(true);
    expect(notched(app.screen()[1]!)).toContain('trace ●');
  });

  it('selects the first search match as you type and keeps it on Enter', async () => {
    const { app, viewApp } = await open(commerceApi);
    app.press('/');
    expect(viewApp.snapshot().searching).toBe(true);
    app.type('orders');
    expect(viewApp.snapshot().selected).toBe('orders');
    app.press('enter');
    expect(viewApp.snapshot()).toMatchObject({ selected: 'orders', searching: false });
  });

  it('matches title, subtitle and id but not type', async () => {
    const draft: DiagramDraft = {
      kind: 'architecture',
      title: 'Jobs',
      nodes: [
        { id: 'inbox', type: 'queue', card: { title: 'Inbox' } },
        { id: 'worker', type: 'service', card: { title: 'Worker', subtitle: 'Drains the Queue' } },
      ],
      edges: [{ id: 'drain', from: 'inbox', to: 'worker' }],
    };
    const { app, viewApp } = await open(draft);
    app.press('/');
    app.type('queue');
    expect(viewApp.snapshot().selected).toBe('worker');
    app.press('escape');
    app.press('/');
    app.type('INBOX');
    expect(viewApp.snapshot().selected).toBe('inbox');
  });

  it('restores the earlier selection when search is cancelled', async () => {
    const { app, viewApp } = await open(commerceApi);
    app.press('tab');
    app.press('/');
    app.type('redis');
    expect(viewApp.snapshot().selected).toBe('sessions');
    app.press('escape');
    expect(viewApp.snapshot()).toMatchObject({ selected: commerceApi.nodes[0]!.id, searching: false });
  });

  it('opens views with digits and shows all with 0', async () => {
    const draft: DiagramDraft = {
      ...commerceApi,
      views: [...commerceApi.views!, { id: 'edge', label: 'Edge', nodes: ['edge', 'commerce-api-1'] }],
    };
    const { app, viewApp } = await open(draft);
    expect(app.screen()[0]).toContain(' 1 Data tier ');
    expect(app.screen()[0]).toContain(' 2 Edge ');
    expect(notched(app.screen()[1]!)).toContain('1-2 views');
    app.press('2');
    expect(viewApp.snapshot().view).toBe(1);
    app.press('7');
    expect(viewApp.snapshot().view).toBe(1);
    app.press('0');
    expect(viewApp.snapshot().view).toBeNull();

    const plain = await open({ ...commerceApi, views: undefined });
    expect(plain.app.screen()[0]).not.toContain(' 1 ');
    expect(notched(plain.app.screen()[1]!).join(' ')).not.toContain('view');
    plain.app.press('1');
    expect(plain.viewApp.snapshot().view).toBeNull();
  });

  it('cycles an open view in draft order', async () => {
    const draft: DiagramDraft = { ...commerceApi, views: [{ id: 'mixed', label: 'Mixed', nodes: ['sessions', 'orders', 'edge'] }] };
    const { app, viewApp } = await open(draft);
    app.press('1');
    const order = [1, 2, 3, 4].map(() => (app.press('tab'), viewApp.snapshot().selected));
    expect(order).toEqual(['edge', 'orders', 'sessions', 'edge']);
    app.press('escape');
    app.press('shift+tab');
    expect(viewApp.snapshot().selected).toBe('sessions');
  });

  it('steps back with Esc: search, trace, selection, view', async () => {
    const { app, viewApp } = await open(commerceApi);
    app.press('1');
    app.press('tab');
    app.press('t');
    app.press('/');
    expect(viewApp.snapshot()).toMatchObject({ view: 0, selected: 'orders', trace: true, searching: true });
    app.press('escape');
    expect(viewApp.snapshot()).toMatchObject({ view: 0, selected: 'orders', trace: true, searching: false });
    app.press('escape');
    expect(viewApp.snapshot()).toMatchObject({ view: 0, selected: 'orders', trace: false });
    app.press('escape');
    expect(viewApp.snapshot()).toMatchObject({ view: 0, selected: null });
    app.press('escape');
    expect(viewApp.snapshot().view).toBeNull();
  });

  it('selects with a click and clears on empty space', async () => {
    const { app, viewApp } = await open(commerceApi);
    const title = at(app, 'OpenShip Edge')!;
    app.click(title.x, title.y);
    expect(viewApp.snapshot().selected).toBe('edge');
    expect(app.screen()[MAP.y + 1]![MAP.x + 2]).toBe(' ');
    app.click(MAP.x + 2, MAP.y + 1);
    expect(viewApp.snapshot().selected).toBeNull();
  });

  it('pans with arrows, 4 at a time with Shift', async () => {
    const { app, viewApp } = await open(deployment, { columns: 80, rows: 24 });
    const { x, y } = viewApp.snapshot().camera;
    app.press('right');
    expect(viewApp.snapshot().camera.x).toBe(x + 1);
    app.press('shift+right');
    expect(viewApp.snapshot().camera.x).toBe(x + 5);
    app.press('down');
    expect(viewApp.snapshot().camera.y).toBe(y + 1);
  });

  it('pans past the map’s ends until an end card sits mid-screen, and no further', async () => {
    const { app, viewApp, layout } = await open(deployment, { columns: 80, rows: 24 });
    const map = viewport(80, 24);
    for (let i = 0; i < 60; i++) app.press('shift+left');
    expect(viewApp.snapshot().camera.x).toBe(-Math.floor(map.columns / 2));
    for (let i = 0; i < 200; i++) app.press('shift+right');
    expect(viewApp.snapshot().camera.x).toBe(farthest(layout.width, map.columns));
    const small = await open({ kind: 'architecture', title: 'One', nodes: [{ id: 'a', type: 'service', card: { title: 'Alone' } }], edges: [] });
    small.app.press('shift+left');
    small.app.press('shift+up');
    expect(small.viewApp.snapshot().camera).toEqual({ x: 0, y: 0 });
  });

  it('opens a map wider than the screen across from its first card', async () => {
    const leaves = Array.from({ length: 10 }, (_, i) => ({ id: `leaf${i}`, type: 'service' as const, card: { title: `Leaf ${i}` } }));
    const draft: DiagramDraft = {
      kind: 'architecture',
      title: 'Fan',
      direction: 'DOWN',
      nodes: [{ id: 'hub', type: 'gateway', card: { title: 'Hub' } }, ...leaves],
      edges: leaves.map((leaf) => ({ id: `hub-${leaf.id}`, from: 'hub', to: leaf.id })),
    };
    const { app, layout } = await open(draft, { columns: 80, rows: 24 });
    expect(layout.nodes.hub!.x).toBeGreaterThan(viewport(80, 24).columns);
    expect(at(app, 'Hub')).not.toBeNull();
  });

  it('pans with a drag and the wheel without changing the selection', async () => {
    const { app, viewApp } = await open(deployment, { columns: 80, rows: 24 });
    const sgr = (code: number, x: number, y: number, end: 'M' | 'm') => `\x1b[<${code};${x + 1};${y + 1}${end}`;
    app.input(sgr(0, 40, 10, 'M'));
    app.input(sgr(32, 30, 8, 'M'));
    app.input(sgr(0, 30, 8, 'm'));
    expect(viewApp.snapshot()).toMatchObject({ selected: null, camera: { x: 10, y: 2 } });
    app.wheel(40, 10, 'down');
    expect(viewApp.snapshot().camera).toEqual({ x: 10, y: 5 });
  });

  it('hides the inspector below 100 columns and clamps the camera on resize', async () => {
    const { app } = await open(commerceApi);
    app.press('tab');
    expect(at(app, 'Outgoing 3')).not.toBeNull();
    app.resize(99, 24);
    expect(at(app, 'Outgoing')).toBeNull();

    const wide = await open(deployment, { columns: 80, rows: 24 });
    for (let i = 0; i < 200; i++) wide.app.press('shift+right');
    expect(wide.viewApp.snapshot().camera.x).toBe(farthest(wide.layout.width, viewport(80, 24).columns));
    wide.app.resize(200, 40);
    expect(wide.viewApp.snapshot().camera.x).toBe(farthest(wide.layout.width, viewport(200, 40).columns));
  });

  it('traces upstream through a node already reached downstream', async () => {
    const node = (id: string, title: string) => ({ id, type: 'service' as const, card: { title } });
    const draft: DiagramDraft = {
      kind: 'architecture',
      title: 'Loop',
      nodes: [node('api', 'Api'), node('db', 'Db'), node('ingest', 'Ingest'), node('other', 'Other')],
      edges: [
        { id: 'api-db', from: 'api', to: 'db' },
        { id: 'db-api', from: 'db', to: 'api' },
        { id: 'ingest-db', from: 'ingest', to: 'db' },
        { id: 'other-ingest', from: 'other', to: 'ingest' },
      ],
    };
    const { app } = await open(draft, { columns: 140, rows: 32 });
    app.press('tab');
    const dim = (title: string) => {
      const cell = at(app, title)!;
      return app.cell(cell.x, cell.y).dim;
    };
    expect(dim('Ingest')).toBe(true);
    app.press('t');
    expect([dim('Db'), dim('Ingest'), dim('Other')]).toEqual([false, false, false]);
  });

  it('wraps long inspector lines without losing words', async () => {
    // The second row fills the inspector's 34 columns exactly, so a hanging indent added after wrapping would cut it.
    const label = 'gggg hhhh iiii jjjj kkkk llll mmmm nnnn oooo pppp qqqq rrrr';
    const draft: DiagramDraft = {
      kind: 'architecture',
      title: 'Wrap',
      nodes: [
        { id: 'a', type: 'service', card: { title: 'Alpha' } },
        { id: 'b', type: 'service', card: { title: 'Beta' } },
      ],
      edges: [{ id: 'ab', from: 'a', to: 'b', label }],
    };
    const { app } = await open(draft);
    app.press('tab');
    const top = at(app, 'Outgoing 1')!;
    const rows = app.screen().slice(top.y + 1, top.y + 4).map((row) => row.slice(top.x, -1).trim()).filter(Boolean);
    expect(rows.join(' ')).toBe(`→ Beta  ${label}`);
    expect(rows.join(' ')).not.toContain('…');
  });

  it('ignores a late terminal reply', async () => {
    const { app, viewApp } = await open(commerceApi);
    app.press('tab');
    const before = viewApp.snapshot();
    app.input('\x1b]11;rgb:0000/0000/0000\x07');
    expect(viewApp.snapshot()).toEqual(before);
  });

  it('ignores letters that arrive in a burst', async () => {
    const { app, viewApp, quit } = await open(commerceApi);
    app.press('tab');
    app.input('tq');
    expect(viewApp.snapshot().trace).toBe(false);
    expect(quit).not.toHaveBeenCalled();
    app.input('t');
    expect(viewApp.snapshot().trace).toBe(true);
  });

  it('keeps the selection across a reload when the node still exists', async () => {
    const { app, viewApp } = await open(commerceApi);
    app.press('1');
    app.press('tab');
    viewApp.show(await layoutCells(commerceApi, metrics));
    expect(viewApp.snapshot()).toMatchObject({ selected: 'orders', view: 0 });
    const withoutOrders: DiagramDraft = {
      ...commerceApi,
      nodes: commerceApi.nodes.filter((n) => n.id !== 'orders'),
      edges: commerceApi.edges.filter((e) => e.to !== 'orders'),
      views: [],
    };
    viewApp.show(await layoutCells(withoutOrders, metrics));
    expect(viewApp.snapshot()).toMatchObject({ selected: null, view: null });
  });

  it('shows the watch report in the footer', async () => {
    const { app, viewApp } = await open(commerceApi);
    viewApp.report('✗ 1 error: nodes[2].type is not a node type');
    app.frame.redraw();
    expect(app.screen().at(-1)).toContain('✗ 1 error: nodes[2].type is not a node type');
    viewApp.report(null);
    app.frame.redraw();
    expect(app.screen().at(-1)).not.toContain('✗');
  });

  it('lists every edge in the inspector and links evidence', async () => {
    const { app } = await open(commerceApi);
    app.press('/');
    app.type('orders');
    app.press('enter');
    expect(at(app, 'Incoming 3')).not.toBeNull();
    const evidence = at(app, 'infra/orders/postgres.tf:12')!;
    expect(app.cell(evidence.x, evidence.y).link).toBe('https://github.com/omsimos/stackmap/blob/main/infra/orders/postgres.tf#L12');
  });

  it.each(['dark', 'light'] as const)('paints every cell from the %s theme, never the terminal’s own', async (theme) => {
    const { app } = await open(commerceApi, { columns: 120, rows: 32 }, theme);
    const { surface, card } = paletteFor(theme);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 120; x++) expect(app.cell(x, y).bg).not.toBe('default');
    for (let x = 0; x < 120; x++) expect(app.cell(x, 0).bg).toBe(surface.raised);
    for (let y = 2; y < 31; y++) expect(app.cell(119 - 2, y).bg).toBe(surface.raised);
    const edge = at(app, 'OpenShip Edge')!;
    expect(app.cell(edge.x, edge.y).bg).toBe(card(commerceApi.nodes.find((n) => n.id === 'edge')!.type).fill);
    expect(new Set(app.screen().slice(1, -1).flatMap((row, y) => [...row].map((_, x) => app.cell(x, y + 1).bg)))).toContain(surface.page);
  });

  it('quits with q and Ctrl+C', async () => {
    const { app, quit } = await open(commerceApi);
    app.press('q');
    expect(quit).toHaveBeenCalledTimes(1);
    app.press('ctrl+c');
    expect(quit).toHaveBeenCalledTimes(2);
  });

  it('links evidence to the source', () => {
    expect(view.evidenceUrl({ url: 'https://g.com/a/b/blob/main/' }, { file: 'src/x.ts', line: 12 })).toBe(
      'https://g.com/a/b/blob/main/src/x.ts#L12',
    );
    expect(view.evidenceUrl({ url: 'https://g.com/a/b/blob/main' }, { file: 'src/x.ts' })).toBe('https://g.com/a/b/blob/main/src/x.ts');
    expect(view.evidenceUrl(undefined, { file: 'src/x.ts' })).toBeUndefined();
  });

  it('draws control characters from the diagram and the watch report as U+FFFD', async () => {
    const { app, viewApp } = await open(hostile(commerceApi));
    viewApp.report(`${OSC52}cannot read d.json`);
    app.frame.redraw();
    const cells = () => app.screen().flatMap((_, y) => Array.from({ length: 120 }, (_, x) => app.cell(x, y).text));
    expect(app.screen().join('\n')).toContain(`${OSC52_SHOWN}Note`);
    expect(app.screen().at(-1)).toContain(`${OSC52_SHOWN}cannot read d.json`);
    expect(cells().some((c) => CONTROL.test(c))).toBe(false);
    app.press('tab');
    expect(app.screen().join('\n')).toContain(`${OSC52_SHOWN}OpenShip Edge`);
    expect(app.screen().join('\n')).toContain(`│    ${OSC52_SHOWN}call`);
    expect(cells().some((c) => CONTROL.test(c))).toBe(false);
  });

  it('keeps control characters out of evidence links', () => {
    const url = view.evidenceUrl({ url: `https://g.com/a\x1b]8;;/blob/main` }, { file: `src/${OSC52}x y.ts`, line: 3 })!;
    expect(url).not.toMatch(CONTROL);
    expect(url).toBe('https://g.com/a]8;;/blob/main/src/%5D52%3Bc%3BaGk%3Dx%20y.ts#L3');
    expect(view.evidenceUrl({ url: 'https://g.com' }, { file: 'src/\ud800.ts' })).toBe('https://g.com/src/%EF%BF%BD.ts');
  });

  const sgr = (code: number, x: number, y: number, end: 'M' | 'm' = 'M') => `\x1b[<${code};${x + 1};${y + 1}${end}`;
  const settle = (app: TestApp, ms = 1500) => {
    for (let t = 0; t < ms; t += 16) app.advance(16);
  };
  /** Past the idle time and long enough for the slowest packet to land. */
  const rest = (app: TestApp) => {
    for (let t = 0; t < IDLE_MS + 30000; t += 50) app.advance(50);
  };
  /** The map's colors, cell by cell: a packet changes them but not the text. */
  const mapColors = (app: TestApp) => {
    const colors: string[] = [];
    for (let y = 1; y < 31; y++) for (let x = 0; x < 81; x++) colors.push(String(app.cell(x, y).fg));
    return colors.join(' ');
  };

  it('lists ranked search results and picks one with the arrows', async () => {
    const draft: DiagramDraft = {
      kind: 'architecture',
      title: 'Shop',
      nodes: [
        { id: 'store', type: 'database', card: { title: 'Store', subtitle: 'Keeps orders' } },
        { id: 'orders', type: 'service', card: { title: 'Orders' } },
        { id: 'worker', type: 'queue', card: { title: 'Order worker' } },
      ],
      edges: [{ id: 'write', from: 'orders', to: 'store' }],
    };
    const { app, viewApp } = await open(draft);
    app.press('/');
    app.type('ord');
    expect(at(app, '3 found')).not.toBeNull();
    expect(viewApp.snapshot().selected).toBe('orders');
    app.press('down');
    expect(viewApp.snapshot().selected).toBe('worker');
    app.press('down');
    expect(viewApp.snapshot().selected).toBe('store');
    app.press('up');
    app.press('enter');
    expect(viewApp.snapshot()).toMatchObject({ selected: 'worker', searching: false });
    expect(at(app, '3 found')).toBeNull();
  });

  it('shows every key in the help and closes it with the next key', async () => {
    const { app, viewApp, quit } = await open(commerceApi);
    app.press('?');
    expect(viewApp.snapshot().help).toBe(true);
    expect(at(app, 'trace everything upstream and downstream')).not.toBeNull();
    app.press('q');
    expect(quit).not.toHaveBeenCalled();
    expect(viewApp.snapshot().help).toBe(false);
    expect(at(app, 'trace everything upstream and downstream')).toBeNull();
    app.press('?');
    app.press('escape');
    expect(viewApp.snapshot()).toMatchObject({ help: false, selected: null });
  });

  it('names the card under the mouse in the footer', async () => {
    const { app, viewApp } = await open(commerceApi);
    const title = at(app, 'OpenShip Edge')!;
    app.input(sgr(35, title.x, title.y));
    expect(viewApp.snapshot().hovered).toBe('edge');
    expect(app.screen().at(-1)).toMatch(/OpenShip Edge · \w+ · ←\d+ →\d+/);
    app.input(sgr(35, MAP.x + 2, MAP.y + 1));
    expect(viewApp.snapshot().hovered).toBeNull();
    expect(app.screen().at(-1)).not.toContain('OpenShip Edge');
  });

  it('drops whole hints when the watch report crowds the frame', async () => {
    const { app, viewApp } = await open(commerceApi, { columns: 80, rows: 24 });
    viewApp.report('cannot read live.json: ENOENT: no such file or directory');
    app.frame.redraw();
    const chips = notched(app.screen().at(-1)!);
    expect(chips.some((chip) => chip.startsWith('cannot read'))).toBe(true);
    const hints = chips.filter((chip) => !chip.startsWith('cannot read'));
    for (const hint of hints) expect(['tab select', '←↑↓→ pan', 'esc back']).toContain(hint);
  });

  it('shows scrollbars on a map larger than the screen and pans by clicking them', async () => {
    const { app, viewApp, layout } = await open(deployment, { columns: 80, rows: 24 });
    const map = viewport(80, 24);
    const bar = () => app.screen()[MAP.y + map.rows]!.slice(MAP.x, MAP.x + map.columns);
    expect(bar()).toMatch(/^ +━+ +$/);
    app.click(MAP.x + map.columns - 1, MAP.y + map.rows);
    expect(viewApp.snapshot().camera.x).toBe(farthest(layout.width, map.columns));
    expect(bar()).toMatch(/^ +━+$/);
    const small = await open({ kind: 'architecture', title: 'One', nodes: [{ id: 'a', type: 'service', card: { title: 'Alone' } }], edges: [] });
    expect(small.app.screen().some((row) => /[┃━]/.test(row.slice(0, 81)))).toBe(false);
  });

  it('glides the camera to a selected card and lands where a jump would', async () => {
    const size = { columns: 80, rows: 24 };
    const gliding = await open(deployment, size, 'dark', true);
    const jumping = await open(deployment, size);
    settle(gliding.app);
    const offScreen = (id: string | null) => !!id && jumping.layout.nodes[id]!.x > size.columns;
    for (let i = 0; i < deployment.nodes.length && !offScreen(jumping.viewApp.snapshot().selected); i++) {
      gliding.app.press('tab');
      jumping.app.press('tab');
    }
    expect(gliding.viewApp.snapshot().camera).toEqual(jumping.viewApp.snapshot().camera);
    expect(gliding.app.screen()).not.toEqual(jumping.app.screen());
    rest(gliding.app);
    rest(jumping.app);
    expect(gliding.app.screen()).toEqual(jumping.app.screen());
  });

  it('draws the map in when it opens, and a key finishes at once', async () => {
    const onMap = (app: TestApp) => app.screen().slice(1, -1).some((row) => row.slice(0, 81).includes('OpenShip Edge'));
    const opening = await open(commerceApi, { columns: 120, rows: 32 }, 'dark', true);
    expect(onMap(opening.app)).toBe(false);
    settle(opening.app);
    expect(onMap(opening.app)).toBe(true);
    const hurried = await open(commerceApi, { columns: 120, rows: 32 }, 'dark', true);
    hurried.app.press('t');
    expect(onMap(hurried.app)).toBe(true);
  });

  it('runs packets along the edges, lands them once the view goes idle and starts again on a key', async () => {
    const { app, viewApp } = await open(commerceApi, { columns: 120, rows: 32 }, 'dark', true);
    settle(app, 400);
    expect(viewApp.snapshot().packets).toBeGreaterThan(0);
    const before = mapColors(app);
    app.advance(300);
    expect(mapColors(app)).not.toBe(before);
    rest(app);
    expect(viewApp.snapshot().packets).toBe(0);
    const resting = mapColors(app);
    app.advance(300);
    expect(mapColors(app)).toBe(resting);
    app.press('right');
    settle(app, 400);
    expect(viewApp.snapshot().packets).toBeGreaterThan(0);
  });

  it('runs packets only on the selected card’s edges', async () => {
    const { app, viewApp } = await open(commerceApi, { columns: 120, rows: 32 }, 'dark', true);
    const flying = () => {
      let sum = 0;
      for (let t = 0; t < 6000; t += 50) {
        app.advance(50);
        sum += viewApp.snapshot().packets;
      }
      return sum;
    };
    const everywhere = flying();
    app.press('/');
    app.type('orders');
    app.press('enter');
    const selected = flying();
    expect(selected).toBeGreaterThan(0);
    expect(selected).toBeLessThan(everywhere);
  });

  it('holds the edges still without motion', async () => {
    const { app, viewApp } = await open(commerceApi);
    settle(app, 400);
    expect(viewApp.snapshot().packets).toBe(0);
  });

  it('spreads a ring from a card as it is selected', async () => {
    const draft: DiagramDraft = { kind: 'architecture', title: 'One', nodes: [{ id: 'a', type: 'service', card: { title: 'Alone' } }], edges: [] };
    const { app } = await open(draft, { columns: 120, rows: 32 }, 'dark', true);
    settle(app);
    const lines = () => [...app.screen().slice(1, -1).map((row) => row.slice(0, 81)).join('')].filter((c) => c === '─').length;
    const still = lines();
    app.press('tab');
    app.advance(100);
    expect(lines()).toBeGreaterThan(still);
    settle(app, 1000);
    expect(lines()).toBe(still);
  });

  it('counts nodes and edges and bars each type, for the open view', async () => {
    const { app } = await open(commerceApi);
    expect(at(app, `${commerceApi.nodes.length} nodes · ${commerceApi.edges.length} edges`)).not.toBeNull();
    for (const type of new Set(commerceApi.nodes.map((n) => n.type))) expect(at(app, type)).not.toBeNull();
    const first = commerceApi.views![0]!;
    app.press('1');
    expect(at(app, `${first.nodes.length} nodes ·`)).not.toBeNull();
  });
});
