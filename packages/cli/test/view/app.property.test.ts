import * as fc from 'fast-check';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { layoutCells, type CellLayout, type TextMetrics } from '@stackmap/layout';
import { paletteFor } from '../../src/view/palette';
import { printable } from '../../src/view/printable';
import { NO_FOCUS, rasterize } from '../../src/view/raster';
import type { DraftName, Id, ModelDraft } from '../../verify/view.tla';
import { graph, text } from '../arbitraries';
import { CONTROL } from './hostile';
import { node24 } from './node24';

type ViewModule = typeof import('../../src/view/app');
type CreateTestApp = typeof import('tui').createTestApp;
type Size = { columns: number; rows: number };

const INSPECTOR = 39;
const mapOf = ({ columns, rows }: Size) => ({ columns: columns - (columns >= 100 ? INSPECTOR : 0), rows: Math.max(0, rows - 2) });
const key = fc.constantFrom('tab', 'shift+tab', 't', '/', 'escape', 'enter', '0', '1', '2', '3', 'left', 'right', 'up', 'down', 'shift+left', 'shift+right', 'shift+up', 'shift+down');

describe.skipIf(!node24)('view app', () => {
  let view: ViewModule;
  let createTestApp: CreateTestApp;
  let metrics: TextMetrics;
  beforeAll(async () => {
    view = await import('../../src/view/app');
    ({ createTestApp } = await import('tui'));
    ({ tuiMetrics: metrics } = await import('../../src/view/metrics'));
  });

  function open(layout: CellLayout, size: Size) {
    const quit = vi.fn();
    const viewApp = view.createViewApp({ theme: 'dark', metrics, quit });
    const app = createTestApp({ ...size, mouse: true, view: viewApp.view, keys: viewApp.keys });
    viewApp.show(layout);
    app.frame.redraw();
    const centring = () => {
      const map = mapOf(size);
      return { x: Math.max(0, Math.floor((map.columns - layout.width) / 2)), y: Math.max(0, Math.floor((map.rows - layout.height) / 2)) };
    };
    /** where a cell of the layout is on screen */
    const onScreen = (x: number, y: number) => {
      const [c, { camera }] = [centring(), viewApp.snapshot()];
      return { x: x + c.x - camera.x, y: 1 + y + c.y - camera.y };
    };
    return { app, viewApp, quit, onScreen };
  }
  /** Big enough to show the whole diagram beside the inspector. */
  const roomFor = (layout: CellLayout, rows = 0): Size => ({ columns: Math.max(100, layout.width + INSPECTOR), rows: Math.max(rows, layout.height + 2) });

  describe('does what its model does', () => {
    const titled = { a: '1a1', b: '2b2', c: '3c3' };
    const draftOf = ({ nodes, views }: ModelDraft): DiagramDraft => ({
      kind: 'architecture',
      title: 'Model',
      nodes: nodes.map((id) => ({ id, type: 'service', card: { title: titled[id] } })),
      edges: nodes.slice(1).map((id, i) => ({ id: `e${i}`, from: nodes[i]!, to: id })),
      views: views.map((v) => ({ ...v, label: v.id })),
    });
    type Model = typeof import('../../verify/view.tla');
    type Step = { show: DraftName } | { press: 'tab' | 'shift+tab' | 't' | '/' | 'enter' | 'escape' | '0' | '1' | '2' | '3' } | { type: Id } | { click: Id | null };
    const id = fc.constantFrom<Id>('a', 'b', 'c');
    const step: fc.Arbitrary<Step> = fc.oneof(
      { weight: 6, arbitrary: fc.record({ press: fc.constantFrom('tab', 'shift+tab', 't', '/', 'enter', 'escape', '0', '1', '2', '3') }) },
      { weight: 2, arbitrary: fc.record({ type: id }) },
      { weight: 2, arbitrary: fc.record({ click: fc.option(id, { nil: null }) }) },
      { weight: 1, arbitrary: fc.record({ show: fc.constantFrom<DraftName>('full', 'renumbered', 'small') }) },
    );
    const pressModel = (model: Model, name: string) => {
      if (name === 'tab') model.tab(1);
      else if (name === 'shift+tab') model.tab(-1);
      else if (name === 't') model.toggleTrace();
      else if (name === '/') model.search();
      else if (name === 'enter') model.submit();
      else if (name === 'escape') model.escape();
      else model.openView(Number(name) as 0 | 1 | 2 | 3);
    };

    it('after any keys, clicks, searches and reloads', async () => {
      const { DRAFTS } = await import('../../verify/view.tla');
      const layouts = new Map<DraftName, CellLayout>();
      for (const name of ['full', 'renumbered', 'small'] as const) layouts.set(name, await layoutCells(draftOf(DRAFTS[name]), metrics));
      const size = { columns: 130, rows: 40 };

      await fc.assert(
        fc.asyncProperty(fc.constantFrom<DraftName>('full', 'renumbered', 'small'), fc.array(step, { maxLength: 25, size: 'max' }), async (first, steps) => {
          vi.resetModules();
          const model = await import('../../verify/view.tla');
          const started = open(layouts.get(first)!, size);
          const { app, viewApp } = started;
          let current = first;
          model.show(first);
          let typed = 0;
          for (const s of steps) {
            if ('show' in s) {
              model.show(s.show);
              current = s.show;
              viewApp.show(layouts.get(current)!);
              app.frame.redraw();
            } else if ('press' in s) {
              if (s.press === '/' && !model.state().searching) typed = 0;
              else if (/^[t/0-3]$/.test(s.press) && model.state().searching) continue;
              pressModel(model, s.press);
              app.press(s.press);
            } else if ('type' in s) {
              if (!model.state().searching) continue;
              for (; typed > 0; typed--) app.press('backspace');
              app.type(s.type);
              typed = 1;
              model.type(s.type);
            } else {
              const map = app.screen().map((row) => row.slice(0, mapOf(size).columns));
              const y = s.click === null ? 1 : map.findIndex((row, i) => i > 0 && row.includes(titled[s.click!]));
              if (y < 0) continue;
              const x = s.click === null ? 0 : map[y]!.indexOf(titled[s.click]);
              app.click(x, y);
              model.click(s.click);
            }
            const { camera: _, ...now } = viewApp.snapshot();
            expect(now).toEqual(model.state());
          }
        }),
        { numRuns: 300 },
      );
    });
  });

  it('keeps the camera on the diagram, shows a card it selects, and draws exactly the cells under the camera', async () => {
    const size = fc.record({ columns: fc.oneof(fc.integer({ min: 20, max: 99 }), fc.integer({ min: 100, max: 150 })), rows: fc.integer({ min: 4, max: 24 }) });
    type Move = { key: string } | { resize: Size } | { wheel: 'up' | 'down' } | { drag: [number, number, number, number] };
    const move: fc.Arbitrary<Move> = fc.oneof(
      { weight: 5, arbitrary: fc.record({ key }) },
      fc.record({ resize: size }),
      fc.record({ wheel: fc.constantFrom('up' as const, 'down' as const) }),
      fc.record({ drag: fc.tuple(fc.nat(60), fc.nat(20), fc.nat(60), fc.nat(20)) }),
    );
    const mouse = (code: number, x: number, y: number, end: 'M' | 'm') => `\x1b[<${code};${x + 1};${y + 1}${end}`;
    await fc.assert(
      fc.asyncProperty(graph(), size, fc.array(move, { maxLength: 12 }), async (draft, first, moves) => {
        const layout = await layoutCells(draft, metrics);
        const { ch, w } = rasterize(layout, paletteFor('dark'), NO_FOCUS, metrics);
        const { app, viewApp } = open(layout, first);
        let now = first;
        for (const m of moves) {
          if ('key' in m) app.press(m.key);
          else if ('resize' in m) app.resize((now = m.resize).columns, now.rows);
          else if ('wheel' in m) app.wheel(1, 1, m.wheel);
          else {
            const [x0, y0, x1, y1] = m.drag;
            app.input(mouse(0, x0, y0, 'M'));
            app.input(mouse(32, x1, y1, 'M'));
            app.input(mouse(0, x1, y1, 'm'));
          }
          const { camera, selected } = viewApp.snapshot();
          const map = mapOf(now);
          expect(camera.x).toBeGreaterThanOrEqual(0);
          expect(camera.y).toBeGreaterThanOrEqual(0);
          expect(camera.x).toBeLessThanOrEqual(Math.max(0, layout.width - map.columns));
          expect(camera.y).toBeLessThanOrEqual(Math.max(0, layout.height - map.rows));
          if ('key' in m && /tab/.test(m.key) && selected && !viewApp.snapshot().searching) {
            const card = layout.nodes[selected]!;
            expect([card.x >= camera.x, card.y >= camera.y]).toEqual([true, true]);
            expect(card.x + Math.min(card.w, map.columns)).toBeLessThanOrEqual(camera.x + map.columns);
            expect(card.y + Math.min(card.h, map.rows)).toBeLessThanOrEqual(camera.y + map.rows);
          }
        }
        const { camera } = viewApp.snapshot();
        const map = mapOf(now);
        const left = Math.max(0, Math.floor((map.columns - layout.width) / 2));
        const top = 1 + Math.max(0, Math.floor((map.rows - layout.height) / 2));
        for (let y = 0; y < Math.min(map.rows, layout.height); y++)
          for (let x = 0; x < Math.min(map.columns, layout.width); x++) {
            const i = (camera.y + y) * w + camera.x + x;
            const width = metrics.width(ch[i]!);
            if (width === 0 || x + width > map.columns) continue;
            expect(app.cell(left + x, top + y).text, `column ${x}, row ${y}`).toBe(ch[i]);
          }
      }),
      { numRuns: 60 },
    );
  });

  it('dims all but the selected node and its neighbours, or with trace, all it reaches or is reached from', async () => {
    const reach = (edges: DiagramDraft['edges'], from: string, forward: boolean) => {
      const seen = new Set([from]);
      for (let size = 0; size !== seen.size; ) {
        size = seen.size;
        for (const e of edges) if (seen.has(forward ? e.from : e.to)) seen.add(forward ? e.to : e.from);
      }
      return seen;
    };
    const linked = fc.integer({ min: 2, max: 6 }).chain((count) => {
      const ids = ['a', 'b', 'c', 'd', 'e', 'f'].slice(0, count);
      const id = fc.constantFrom(...ids);
      const links = fc.array(fc.record({ from: id, to: id }), { maxLength: 9, size: 'max' }).map((ends) => ends.map((e, i) => ({ id: `e${i}`, ...e })));
      return fc.record({ ids: fc.constant(ids), links });
    });
    await fc.assert(
      fc.property(linked, ({ ids, links }) => {
        const draft: DiagramDraft = { kind: 'architecture', title: 'T', nodes: ids.map((id) => ({ id, type: 'service', card: { title: id } })), edges: links };
        const nodes = Object.fromEntries(ids.map((id, i) => [id, { x: 0, y: 4 * i, w: 14, h: 3 }]));
        const layout: CellLayout = { draft, width: 14, height: 4 * ids.length, nodes, groups: {}, edges: {}, labels: {}, stages: {} };
        const { app, viewApp, onScreen } = open(layout, roomFor(layout));
        const lit = () =>
          ids.filter((id) => {
            const { x, y } = onScreen(nodes[id]!.x, nodes[id]!.y);
            return !app.cell(x, y).dim;
          });
        const visited = ids.map(() => {
          app.press('tab');
          const selected = viewApp.snapshot().selected!;
          const touching = links.filter((e) => e.from === selected || e.to === selected).flatMap((e) => [e.from, e.to]);
          expect(lit()).toEqual(ids.filter((id) => id === selected || touching.includes(id)));
          app.press('t');
          const [down, up] = [reach(links, selected, true), reach(links, selected, false)];
          expect(lit()).toEqual(ids.filter((id) => down.has(id) || up.has(id)));
          app.press('t');
          return selected;
        });
        expect(visited.sort()).toEqual(ids);
      }),
      { numRuns: 400 },
    );
  });

  it('opens each view by its number, and takes digits typed a second apart one at a time', async () => {
    const typing = fc.record({ number: fc.nat(60), gap: fc.nat(1500) });
    const layout: CellLayout = { draft: { kind: 'architecture', title: 'T', nodes: [{ id: 'a', type: 'service', card: { title: 'A' } }], edges: [] }, width: 14, height: 3, nodes: { a: { x: 0, y: 0, w: 14, h: 3 } }, groups: {}, edges: {}, labels: {}, stages: {} };
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      await fc.assert(
        fc.property(fc.integer({ min: 1, max: 50 }), fc.array(typing, { minLength: 1, maxLength: 6 }), (count, typed) => {
          const views = Array.from({ length: count }, (_, i) => ({ id: `v${i}`, label: 'V', nodes: ['a'] }));
          const { app, viewApp } = open({ ...layout, draft: { ...layout.draft, views } }, { columns: 100, rows: 12 });
          expect(app.screen().at(-1)).toContain(count === 1 ? '1 view ·' : `1-${count} views`);
          let expected: number | null = null;
          const enter = (n: number) => {
            if (n <= count) expected = n ? n - 1 : null;
          };
          for (const { number, gap } of typed) {
            vi.advanceTimersByTime(1000);
            const [first, second] = String(number);
            app.press(first!);
            enter(Number(first));
            if (second) {
              vi.advanceTimersByTime(gap);
              app.press(second);
              enter(gap < 1000 && number <= count ? number : Number(second));
            }
            expect(viewApp.snapshot().view).toBe(expected);
          }
        }),
        { numRuns: 500 },
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes every word of the inspector, however it wraps', async () => {
    const words = fc.array(fc.string({ unit: fc.constantFrom(...'abcdefgh注🚚'), minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 14 }).map((w) => w.join(' '));
    const lone: DiagramDraft = {
      kind: 'architecture',
      title: 'Wrap',
      nodes: [
        { id: 'a', type: 'service', card: { title: 'Alpha' } },
        { id: 'b', type: 'service', card: { title: 'Beta' } },
      ],
      edges: [{ id: 'ab', from: 'a', to: 'b' }],
    };
    const layout = await layoutCells(lone, metrics);
    const packed = (s: string) => s.replace(/\s/g, '');
    await fc.assert(
      fc.property(fc.record({ title: words, subtitle: words, label: words, item: words, note: words }), ({ title, subtitle, label, item, note }) => {
        const draft: DiagramDraft = {
          ...lone,
          subtitle,
          nodes: [{ ...lone.nodes[0]!, card: { title, subtitle }, evidence: [{ file: 'src/a.ts', note }] }, lone.nodes[1]!],
          edges: [{ ...lone.edges[0]!, label }],
          notes: [{ title: note, items: [item] }],
        };
        const { app } = open({ ...layout, draft }, roomFor(layout, 90));
        const inspector = () => packed(app.screen().slice(2, -2).map((row) => row.slice(row.lastIndexOf('│', row.length - 2) + 1, row.lastIndexOf('│'))).join(''));
        for (const shown of [subtitle, note, `• ${item}`]) expect(inspector()).toContain(packed(shown));
        app.press('tab');
        for (const shown of [title, subtitle, `→ Beta  ${label}`, `src/a.ts${note}`]) expect(inspector()).toContain(packed(shown));
        expect(inspector()).not.toContain('…');
      }),
      { numRuns: 80 },
    );
  });

  it('shows each control character as U+FFFD, and puts none in a cell or a link, whichever keys are pressed', async () => {
    await fc.assert(
      fc.asyncProperty(graph({ controls: true }), text({ controls: true }), fc.array(key, { maxLength: 6 }), async (draft, status, keys) => {
        const layout = await layoutCells(draft, metrics);
        const size = { columns: 120, rows: 30 };
        const { app, viewApp } = open(layout, size);
        viewApp.report(status);
        app.frame.redraw();
        expect(app.screen().at(-1)!.trimEnd().endsWith(printable(status).trimEnd())).toBe(true);
        expect(app.screen()[0]).toContain(printable(draft.title));
        for (const k of ['', ...keys]) {
          if (k) app.press(k);
          for (let y = 0; y < size.rows; y++)
            for (let x = 0; x < size.columns; x++) {
              const { text: shown, link } = app.cell(x, y);
              if (CONTROL.test(shown) || CONTROL.test(link ?? '')) expect.fail(`a control character at column ${x}, row ${y}`);
            }
        }
      }),
      { numRuns: 40 },
    );
  });

  it('takes letters that arrive together as data, never as commands', async () => {
    const layout = await layoutCells({ kind: 'architecture', title: 'T', nodes: [{ id: 'a', type: 'service', card: { title: 'A' } }], edges: [] }, metrics);
    await fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom(...'qt/0123xyz'), minLength: 2, maxLength: 8 }), fc.boolean(), (burst, selected) => {
        const { app, viewApp, quit } = open(layout, { columns: 100, rows: 20 });
        if (selected) app.press('tab');
        const before = viewApp.snapshot();
        app.input(burst);
        app.input(`\x1b]11;rgb:${burst}\x07`);
        expect(viewApp.snapshot()).toEqual(before);
        expect(quit).not.toHaveBeenCalled();
      }),
    );
  });
});

describe.skipIf(!node24)('evidenceUrl', () => {
  it('is a URL under the source that names the file and line, and holds no control character', async () => {
    const { evidenceUrl } = await import('../../src/view/app');
    const file = fc.array(fc.oneof(text({ controls: true }), fc.string({ unit: 'binary' }), fc.constantFrom('a#b', 'c?d', '100%', 'e f', '\ud800')), { minLength: 1, maxLength: 4 }).map((s) => s.join('/'));
    await fc.assert(
      fc.property(file, fc.option(fc.nat(9999), { nil: undefined }), fc.constantFrom('', '/'), fc.constantFrom('', '\x1b]8;;', '\n'), (path, line, slash, control) => {
        const url = evidenceUrl({ url: `https://g.com/a${control}/blob${slash}` }, { file: path, line })!;
        expect(url).not.toMatch(CONTROL);
        expect(url).toMatch(/^https:\/\/g\.com\/a(\]8;;)?\/blob\/[^#? ]*(#L\d+)?$/);
        expect(new URL(url).hash).toBe(line === undefined ? '' : `#L${line}`);
      }),
      { numRuns: 500 },
    );
    expect(evidenceUrl(undefined, { file: 'a' })).toBeUndefined();
  });
});
