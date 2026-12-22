import { center, drawBox, type Frame, Input, type Key, matchesShortcut, type Mouse, type Rect, type StyleInput, text, wrap } from 'tui';
import { foldCase, type DiagramDraft, type DiagramEdge, type DiagramNode, type Evidence, type ThemeName } from '@stackmap/core';
import type { CellLayout, TextMetrics } from '@stackmap/layout';
import { paletteFor, type CellStyle } from './palette';
import { printable, urlPath, urlWithoutControls } from './printable';
import { NO_FOCUS, rasterize, type Focus, type Raster } from './raster';

interface ViewAppOptions { theme: ThemeName; metrics: TextMetrics; quit: () => void }
interface ViewSnapshot {
  selected: string | null;
  trace: boolean;
  view: number | null;
  searching: boolean;
  camera: { x: number; y: number };
}
export interface ViewApp {
  view(frame: Frame): void;
  keys(key: Key): boolean;
  /** a new valid diagram: keeps the selection, view and camera when their ids still exist */
  show(layout: CellLayout): void;
  /** footer status line under --watch; null clears it */
  report(message: string | null): void;
  snapshot(): ViewSnapshot;
}

const INSPECTOR = { columns: 38, minScreen: 100 } as const;
const SEARCH_FIELD = 24;
/** a cut view tab keeps its digit and at least three letters, as `2·Asy…` */
const MIN_TAB = 6;
/** A digit typed this soon after the one that opened a view makes one number with it, for the views past 9. */
const TYPING_MS = 1000;
const PAN = { key: 1, shift: 4, wheelRows: 3, wheelColumns: 6 } as const;
const ARROWS: Partial<Record<Key['name'], [number, number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function evidenceUrl(source: { url: string } | undefined, ev: { file: string; line?: number }): string | undefined {
  if (!source) return undefined;
  return `${urlWithoutControls(source.url).replace(/\/$/, '')}/${urlPath(ev.file)}${ev.line === undefined ? '' : `#L${ev.line}`}`;
}

interface Graph {
  draft: DiagramDraft;
  nodes: Map<string, DiagramNode>;
  out: Map<string, DiagramEdge[]>;
  into: Map<string, DiagramEdge[]>;
}

function indexGraph(draft: DiagramDraft): Graph {
  const out = new Map<string, DiagramEdge[]>();
  const into = new Map<string, DiagramEdge[]>();
  for (const e of draft.edges) {
    out.set(e.from, [...(out.get(e.from) ?? []), e]);
    into.set(e.to, [...(into.get(e.to) ?? []), e]);
  }
  return { draft, nodes: new Map(draft.nodes.map((n) => [n.id, n])), out, into };
}

function neighbourhood(graph: Graph, id: string): Focus {
  const nodes = new Set([id]);
  const edges = new Set<string>();
  for (const e of [...(graph.out.get(id) ?? []), ...(graph.into.get(id) ?? [])]) {
    edges.add(e.id);
    nodes.add(e.from).add(e.to);
  }
  return { nodes, edges, selected: id };
}

function traced(graph: Graph, id: string): Focus {
  const nodes = new Set([id]);
  const edges = new Set<string>();
  // Each direction keeps its own seen set: in a cycle, a node reached downstream must still be walked upstream.
  const walk = (links: Map<string, DiagramEdge[]>, next: (e: DiagramEdge) => string) => {
    const seen = new Set([id]);
    const stack = [id];
    for (let at = stack.pop(); at !== undefined; at = stack.pop()) {
      for (const e of links.get(at) ?? []) {
        edges.add(e.id);
        const peer = next(e);
        if (seen.has(peer)) continue;
        seen.add(peer);
        nodes.add(peer);
        stack.push(peer);
      }
    }
  };
  walk(graph.out, (e) => e.to);
  walk(graph.into, (e) => e.from);
  return { nodes, edges, selected: id };
}

function viewFocus(graph: Graph, members: string[]): Focus {
  const nodes = new Set(members);
  const edges = new Set(graph.draft.edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)).map((e) => e.id));
  return { nodes, edges, selected: null };
}

const isHex = (color: string | undefined): color is `#${string}` => color?.startsWith('#') === true;
const styleOf = ({ fg, ...rest }: CellStyle): StyleInput => ({
  ...rest,
  fg: isHex(fg) ? fg : undefined,
});
const inside = (rect: { x: number; y: number; w: number; h: number }, x: number, y: number) =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h;
const area = ({ x, y, columns, rows }: Rect) => ({ x, y, w: columns, h: rows });

type Segment = [text: string, style: CellStyle];
interface Line { text: string; style: CellStyle; wrap?: boolean; hang?: string }

export function createViewApp(options: ViewAppOptions): ViewApp {
  const palette = paletteFor(options.theme);
  const { metrics } = options;
  const muted = palette.muted;
  const heading: CellStyle = { ...palette.muted, bold: true };
  const strong: CellStyle = { ...palette.text, bold: true };

  let layout: CellLayout | null = null;
  let graph: Graph | null = null;
  let selected: string | null = null;
  let trace = false;
  let view: number | null = null;
  let viewOpenedAt = 0;
  let searching = false;
  let query = '';
  let beforeSearch: string | null = null;
  let camera = { x: 0, y: 0 };
  let drag: { x: number; y: number; camera: { x: number; y: number }; moved: boolean } | null = null;
  let status: string | null = null;
  let map: Rect = { x: 0, y: 0, columns: 0, rows: 0 };
  let shown: Rect = map;
  let cache: { key: string; raster: Raster } | null = null;

  const views = () => graph?.draft.views ?? [];

  function focus(): Focus {
    if (!graph) return NO_FOCUS;
    if (selected) return trace ? traced(graph, selected) : neighbourhood(graph, selected);
    const open = view === null ? undefined : views()[view];
    return open ? viewFocus(graph, open.nodes) : NO_FOCUS;
  }

  function raster(): Raster | null {
    if (!layout) return null;
    const key = `${selected}|${trace}|${view}`;
    if (cache?.key !== key) cache = { key, raster: rasterize(layout, palette, focus(), metrics) };
    return cache.raster;
  }

  function clampCamera() {
    const [w, h] = layout ? [layout.width, layout.height] : [0, 0];
    camera.x = Math.max(0, Math.min(camera.x, w - map.columns));
    camera.y = Math.max(0, Math.min(camera.y, h - map.rows));
  }

  function reveal(id: string) {
    const card = layout?.nodes[id];
    if (!card) return;
    // Right edge first, then left, so a card wider than the map shows its start.
    camera.x = Math.min(Math.max(camera.x, card.x + card.w - map.columns), card.x);
    camera.y = Math.min(Math.max(camera.y, card.y + card.h - map.rows), card.y);
    clampCamera();
  }

  function select(id: string | null) {
    selected = id;
    if (id) reveal(id);
  }

  function matches(value: string): string[] {
    const needle = foldCase(value.trim());
    if (!needle || !graph) return [];
    return graph.draft.nodes
      .filter((n) => [n.id, n.card.title, n.card.subtitle ?? ''].some((field) => foldCase(field).includes(needle)))
      .map((n) => n.id);
  }

  function cycle(step: 1 | -1) {
    if (!graph) return;
    const members = view === null ? undefined : new Set(views()[view]?.nodes);
    const pool = graph.draft.nodes.map((n) => n.id).filter((id) => !members || members.has(id));
    if (!pool.length) return;
    const at = selected ? pool.indexOf(selected) : -1;
    const next = at < 0 ? (step > 0 ? 0 : pool.length - 1) : (at + step + pool.length) % pool.length;
    select(pool[next] ?? null);
  }

  /** Opens view `number`, or the whole diagram for 0; false when there is no such view. */
  function openView(number: number): boolean {
    if (number === 0) {
      view = null;
      return true;
    }
    const next = views()[number - 1];
    if (!next) return false;
    view = number - 1;
    viewOpenedAt = Date.now();
    selected = null;
    if (next.nodes[0]) reveal(next.nodes[0]);
    return true;
  }

  function typeDigit(digit: string): boolean {
    const typed = view === null || selected || Date.now() - viewOpenedAt >= TYPING_MS ? '' : view + 1;
    return openView(Number(`${typed}${digit}`)) || openView(Number(digit));
  }

  function nodeAt(x: number, y: number): string | null {
    if (!layout || !inside(area(map), x, y)) return null;
    const [cx, cy] = [x - shown.x + camera.x, y - shown.y + camera.y];
    return Object.entries(layout.nodes).find(([, card]) => inside(card, cx, cy))?.[0] ?? null;
  }

  function panBy(dx: number, dy: number) {
    camera.x += dx;
    camera.y += dy;
    clampCamera();
    return true;
  }

  function mouse(m: Mouse): boolean {
    switch (m.action) {
      case 'scroll-down': return panBy(0, PAN.wheelRows);
      case 'scroll-up': return panBy(0, -PAN.wheelRows);
      case 'scroll-right': return panBy(PAN.wheelColumns, 0);
      case 'scroll-left': return panBy(-PAN.wheelColumns, 0);
      case 'press':
        if (m.button !== 'left' || !inside(area(map), m.x, m.y)) return false;
        drag = { x: m.x, y: m.y, camera: { ...camera }, moved: false };
        return true;
      case 'drag':
        if (!drag) return false;
        drag.moved ||= m.x !== drag.x || m.y !== drag.y;
        camera = { x: drag.camera.x - (m.x - drag.x), y: drag.camera.y - (m.y - drag.y) };
        clampCamera();
        return true;
      case 'release': {
        if (!drag) return false;
        const { moved } = drag;
        drag = null;
        if (!moved) select(nodeAt(m.x, m.y));
        return true;
      }
      default:
        return false;
    }
  }

  function back(): boolean {
    if (searching) {
      searching = false;
      selected = beforeSearch;
    } else if (trace) trace = false;
    else if (selected) selected = null;
    else if (view !== null) view = null;
    else return false;
    return true;
  }

  function command(key: Key): boolean {
    if (key.name === 'tab') {
      cycle(key.shift ? -1 : 1);
      return true;
    }
    const arrow = ARROWS[key.name];
    if (arrow) {
      const step = key.shift ? PAN.shift : PAN.key;
      return panBy(arrow[0] * step, arrow[1] * step);
    }
    if (key.name !== 'char' || key.ctrl || key.alt) return false;
    if (key.text === 'q') options.quit();
    else if (key.text === 't') trace = !trace;
    else if (key.text === '/') {
      searching = true;
      query = '';
      beforeSearch = selected;
    } else return /^\d$/.test(key.text) && typeDigit(key.text);
    return true;
  }

  function keys(key: Key): boolean {
    // Letters in a burst (an unbracketed paste, a split terminal reply) are data, never commands.
    if (key.name === 'char' && !key.alone) return false;
    if (key.mouse) return mouse(key.mouse);
    if (matchesShortcut(key, 'ctrl+c')) {
      options.quit();
      return true;
    }
    if (key.name === 'escape') return back();
    return searching ? false : command(key);
  }

  /** Every string the app draws goes through here. */
  const put = (frame: Frame, x: number, y: number, value: string, style: CellStyle | null, clip?: Rect) =>
    text(frame, x, y, printable(value), style ? styleOf(style) : undefined, clip);

  function segments(frame: Frame, x: number, y: number, parts: Segment[], clip: Rect) {
    let at = x;
    for (const [value, style] of parts) at = put(frame, at, y, value, style, clip);
    return at;
  }

  function drawMap(frame: Frame) {
    const r = raster();
    if (!r) return;
    shown = center(map, r.w, r.h);
    for (let row = 0; row < shown.rows; row++) {
      const base = (camera.y + row) * r.w + camera.x;
      for (let start = 0, end = 0; start < shown.columns; start = end) {
        const style = r.st[base + start] ?? null;
        let run = '';
        // A wide character cut by the left edge leaves its second half, `''`, which must still take a column.
        for (end = start; end < shown.columns && (r.st[base + end] ?? null) === style; end++) {
          run += r.ch[base + end] || (end === 0 ? ' ' : '');
        }
        put(frame, shown.x + start, shown.y + row, run, style, map);
      }
    }
  }

  function drawHeader(frame: Frame, columns: number) {
    const row: Rect = { x: 0, y: 0, columns, rows: 1 };
    const searchAt = columns - 1 - (searching ? SEARCH_FIELD + 2 : metrics.width('/ search'));
    const left: Rect = { ...row, columns: Math.max(0, searchAt - 2) };
    const draft = graph?.draft;
    let x = segments(frame, 1, 0, draft ? [[draft.title, strong], [` · ${draft.kind}`, muted]] : [['stackmap', strong]], left) + 2;
    for (const [i, v] of views().entries()) {
      const tab = metrics.truncate(`${i + 1}·${v.label}`, left.columns - x - 1);
      if (metrics.width(tab) < MIN_TAB) break;
      x = put(frame, x + 1, 0, tab, i === view ? palette.selected : muted, left) + 1;
    }
    if (!searching) {
      put(frame, searchAt, 0, '/ search', muted, row);
      return;
    }
    put(frame, searchAt, 0, '/', palette.selected, row);
    Input.Root(
      frame,
      {
        id: 'search',
        label: 'Search nodes',
        value: query,
        placeholder: 'title, subtitle or id',
        onValueChange: (value) => {
          query = value;
          const hit = matches(value)[0];
          if (hit) select(hit);
        },
        onSubmit: () => {
          searching = false;
          frame.redraw();
        },
      },
      (root) => Input.Field(root, { x: searchAt + 2, y: 0, columns: SEARCH_FIELD, rows: 1 }),
    );
  }

  function drawFooter(frame: Frame, y: number, columns: number) {
    const count = views().length;
    const parts: Segment[] = searching
      ? [[`type to find · enter keep · esc cancel${query.trim() && !matches(query).length ? ' · no match' : ''}`, muted]]
      : [
          ['tab select · t trace', muted],
          ...(trace ? ([[' ●', palette.selected]] satisfies Segment[]) : []),
          [` · / search · ${count === 1 ? '1 view · ' : count > 1 ? `1-${count} views · ` : ''}arrows pan · esc back · q quit`, muted],
        ];
    const report = status ? metrics.truncate(status, Math.max(0, columns - 2)) : '';
    const reportAt = columns - 1 - metrics.width(report);
    segments(frame, 1, y, parts, { x: 0, y, columns: report ? reportAt - 2 : columns - 1, rows: 1 });
    if (report) put(frame, reportAt, y, report, muted);
  }

  function inspectorLines(): { title: Segment | null; lines: Line[] } {
    if (!graph) return { title: null, lines: [] };
    const { draft } = graph;
    const n = selected ? graph.nodes.get(selected) : undefined;
    const lines: Line[] = [];
    const gap = () => lines.push({ text: '', style: muted });
    if (!n) {
      const open = view === null ? undefined : views()[view];
      lines.push({ text: open?.label ?? draft.title, style: strong });
      const about = open ? open.caption : draft.subtitle;
      if (about) lines.push({ text: about, style: muted, wrap: true });
      gap();
      lines.push({ text: `${draft.nodes.length} nodes · ${draft.edges.length} edges`, style: muted });
      for (const note of draft.notes ?? []) {
        gap();
        lines.push({ text: note.title, style: heading, wrap: true });
        for (const item of note.items) lines.push({ text: `• ${item}`, style: muted, wrap: true, hang: '  ' });
      }
      return { title: [open ? 'view' : 'diagram', heading], lines };
    }
    lines.push({ text: n.card.title, style: strong, wrap: true });
    if (n.card.subtitle) lines.push({ text: n.card.subtitle, style: muted, wrap: true });
    for (const row of n.card.rows ?? []) lines.push({ text: `${row.label}  ${row.value}`, style: muted });
    for (const stat of n.card.stats ?? []) lines.push({ text: `${stat.value}  ${stat.label}`, style: muted });
    const peers = (title: string, edges: DiagramEdge[], peer: (e: DiagramEdge) => string, arrow: string) => {
      if (!edges.length) return;
      gap();
      lines.push({ text: `${title} ${edges.length}`, style: heading });
      for (const e of edges) {
        const other = graph?.nodes.get(peer(e))?.card.title ?? peer(e);
        lines.push({ text: `${arrow} ${other}${e.label ? `  ${e.label}` : ''}`, style: muted, wrap: true, hang: '  ' });
      }
    };
    peers('Incoming', graph.into.get(n.id) ?? [], (e) => e.from, '←');
    peers('Outgoing', graph.out.get(n.id) ?? [], (e) => e.to, '→');
    if (n.evidence?.length) {
      gap();
      lines.push({ text: 'Evidence', style: heading });
      for (const ev of n.evidence) lines.push(...evidenceLines(draft, ev));
    }
    return { title: [n.type, { fg: palette.accent(n.type), bold: true }], lines };
  }

  function evidenceLines(draft: DiagramDraft, ev: Evidence): Line[] {
    const where = `${ev.file}${ev.line === undefined ? '' : `:${ev.line}`}`;
    const link = evidenceUrl(draft.source, ev);
    const lines: Line[] = [link ? { text: `${where} ↗`, style: { ...palette.link, link } } : { text: where, style: muted }];
    if (ev.note) lines.push({ text: `  ${ev.note}`, style: muted, wrap: true, hang: '  ' });
    return lines;
  }

  function drawInspector(frame: Frame, box: Rect) {
    const inner = drawBox(frame.cells, box, { border: 'rounded', style: frame.styles.style(styleOf(palette.group)) });
    const { title, lines } = inspectorLines();
    if (title) put(frame, box.x + 2, box.y, ` ${title[0]} `, title[1], { ...box, columns: box.columns - 2, rows: 1 });
    const pane: Rect = { x: inner.x + 1, y: inner.y, columns: Math.max(0, inner.columns - 2), rows: inner.rows };
    let y = pane.y;
    for (const line of lines) {
      const hang = line.hang ?? '';
      const rows = line.wrap && line.text ? wrap(line.text, pane.columns - metrics.width(hang)) : [line.text];
      for (const [i, row] of rows.entries()) {
        if (y >= pane.y + pane.rows) return;
        const value = i === 0 ? row : hang + row.trimStart();
        put(frame, pane.x, y++, metrics.truncate(value, pane.columns), line.style, pane);
      }
    }
  }

  function draw(frame: Frame) {
    const { columns, rows } = frame.rect;
    const side = columns >= INSPECTOR.minScreen ? INSPECTOR.columns : 0;
    map = { x: 0, y: 1, columns: columns - (side ? side + 1 : 0), rows: Math.max(0, rows - 2) };
    clampCamera();
    drawMap(frame);
    if (side) drawInspector(frame, { x: columns - side, y: 1, columns: side, rows: map.rows });
    drawHeader(frame, columns);
    drawFooter(frame, rows - 1, columns);
  }

  function show(next: CellLayout) {
    const openId = view === null ? undefined : views()[view]?.id;
    layout = next;
    graph = indexGraph(next.draft);
    cache = null;
    const exists = (id: string | null) => (id && graph?.nodes.has(id) ? id : null);
    selected = exists(selected);
    beforeSearch = exists(beforeSearch);
    const reopened = views().findIndex((v) => v.id === openId);
    view = reopened < 0 ? null : reopened;
  }

  return {
    view: draw,
    keys,
    show,
    report: (message) => {
      status = message;
    },
    snapshot: () => ({ selected, trace, view, searching, camera: { ...camera } }),
  };
}
