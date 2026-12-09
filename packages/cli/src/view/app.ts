import { defaultTheme, drawBox, drawMatches, type Frame, Input, type Key, matchesShortcut, type Mouse, paint, type Rect, type StyleInput, text, type Theme, wrap } from 'tui';
import type { DiagramDraft, DiagramEdge, DiagramNode, Evidence, ThemeName } from '@stackmap/core';
import { routeCells, type CellLayout, type CellPoint, type TextMetrics } from '@stackmap/layout';
import { createMinimap, fitMinimap, minimapCell, type MinimapFit } from './minimap';
import { createLens, createSweep, lit, type Point, PULSE, pulseStep, SWEEP_BAND, type Sweep } from './motion';
import { paletteFor, type CellStyle } from './palette';
import { printable, urlPath, urlWithoutControls } from './printable';
import { NO_FOCUS, rasterize, type Focus, type Raster } from './raster';
import { rankMatches } from './search';

export interface ViewAppOptions {
  theme: ThemeName;
  metrics: TextMetrics;
  quit: () => void;
  /** false: the camera jumps, the map opens at once and edges hold still, as a test needs */
  motion?: boolean;
}
export interface ViewSnapshot {
  selected: string | null;
  trace: boolean;
  view: number | null;
  searching: boolean;
  /** where the camera is going; the map glides there */
  camera: { x: number; y: number };
  hovered: string | null;
  help: boolean;
}
export interface ViewApp {
  view(frame: Frame): void;
  /** what tui's own parts, the search field, draw with: the diagram's theme rather than the terminal's palette */
  theme: Theme;
  keys(key: Key): boolean;
  /** a new valid diagram: keeps the selection, view and camera when their ids still exist */
  show(layout: CellLayout): void;
  /** footer status line under --watch; null clears it */
  report(message: string | null): void;
  snapshot(): ViewSnapshot;
}

const INSPECTOR = { columns: 38, minScreen: 100 } as const;
/** In the inspector's column it takes the bottom rows; on a narrow screen it floats over the map's corner. */
const MINIMAP = { rows: 9, floating: { columns: 26, rows: 8 }, minMap: { columns: 48, rows: 14 } } as const;
const SEARCH_FIELD = 24;
const RESULTS = { columns: 44, rows: 8 } as const;
/** a cut view tab keeps its digit and at least three letters, as `2·Asy…` */
const MIN_TAB = 6;
const PAN = { key: 1, shift: 4, wheelRows: 3, wheelColumns: 6 } as const;
const ARROWS: Partial<Record<Key['name'], [number, number]>> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

export function evidenceUrl(source: { url: string } | undefined, ev: { file: string; line?: number }): string | undefined {
  if (!source) return undefined;
  return `${urlWithoutControls(source.url).replace(/\/$/, '')}/${urlPath(ev.file)}${ev.line === undefined ? '' : `#L${ev.line}`}`;
}

interface Graph {
  draft: DiagramDraft;
  nodes: Map<string, DiagramNode>;
  edges: Map<string, DiagramEdge>;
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
  return { draft, nodes: new Map(draft.nodes.map((n) => [n.id, n])), edges: new Map(draft.edges.map((e) => [e.id, e])), out, into };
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

const LINE_GLYPH = /^[─│╭╮╰╯├┤┬┴┼┄┆▶◀▼▲]$/;

const HELP: [keys: string, action: string][] = [
  ['tab  shift+tab', 'select the next or last node'],
  ['click', 'select · drag to pan · wheel scrolls'],
  ['t', 'trace everything upstream and downstream'],
  ['/', 'search · ↑↓ pick · enter keep'],
  ['1-9  0', 'open a view · show everything'],
  ['arrows', 'pan · shift moves 4 at a time'],
  ['m', 'overview on or off'],
  ['esc', 'step back'],
  ['?', 'these keys'],
  ['q', 'quit'],
];

const isHex = (color: string | undefined): color is `#${string}` => color?.startsWith('#') === true;
const styleOf = ({ fg, bg, ...rest }: CellStyle): StyleInput => ({
  ...rest,
  fg: isHex(fg) ? fg : undefined,
  bg: isHex(bg) ? bg : undefined,
});
const inside = (rect: { x: number; y: number; w: number; h: number }, x: number, y: number) =>
  x >= rect.x && y >= rect.y && x < rect.x + rect.w && y < rect.y + rect.h;
const area = ({ x, y, columns, rows }: Rect) => ({ x, y, w: columns, h: rows });

type Segment = [text: string, style: CellStyle];
interface Line { text: string; style: CellStyle; wrap?: boolean; hang?: string }

export function createViewApp(options: ViewAppOptions): ViewApp {
  const palette = paletteFor(options.theme);
  const { metrics } = options;
  const motion = options.motion ?? true;
  const minimap = createMinimap(palette);
  const lens = createLens(motion);
  const muted = palette.muted;
  const heading: CellStyle = { ...palette.muted, bold: true };
  const strong: CellStyle = { ...palette.text, bold: true };
  const { surface } = palette;
  const pill: CellStyle = { fg: surface.onPill, bg: surface.pill, bold: true };
  const rule: CellStyle = { fg: surface.rule };
  const glow: CellStyle = { ...palette.selected };
  const ring: CellStyle = { ...palette.text, bold: true };
  const theme: Theme = {
    ...defaultTheme,
    primary: styleOf(palette.selected),
    muted: styleOf(palette.muted),
    match: styleOf({ ...palette.selected, underline: true }),
    surface: styleOf({ bg: surface.overlay, fg: palette.text.fg }),
  };

  let layout: CellLayout | null = null;
  let graph: Graph | null = null;
  let version = 0;
  let selected: string | null = null;
  let trace = false;
  let view: number | null = null;
  let searching = false;
  let query = '';
  let beforeSearch: string | null = null;
  let camera = { x: 0, y: 0 };
  let shown: Point = { x: 0, y: 0 };
  let sweep: Sweep | null = null;
  let hovered: string | null = null;
  let help = false;
  let overview = true;
  let overviewFit: MinimapFit | null = null;
  let steering = false;
  let results: string[] = [];
  let pick = 0;
  let routes = new Map<string, CellPoint[]>();
  /** frame time the pulse started from; null asks the next frame to start it */
  let pulseFrom: number | null = null;
  let drag: { x: number; y: number; camera: { x: number; y: number }; moved: boolean } | null = null;
  let status: string | null = null;
  let map: Rect = { x: 0, y: 0, columns: 0, rows: 0 };
  let centring = { x: 0, y: 0 };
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
    const key = `${selected}|${trace}|${view}|${version}`;
    if (cache?.key !== key) cache = { key, raster: rasterize(layout, palette, focus(), metrics, true) };
    return cache.raster;
  }

  function clamped({ x, y }: Point): Point {
    const [w, h] = layout ? [layout.width, layout.height] : [0, 0];
    return { x: Math.max(0, Math.min(x, w - map.columns)), y: Math.max(0, Math.min(y, h - map.rows)) };
  }

  /** Moves the camera: a glide for the app's own moves, a jump when the user's hand moves it. */
  function aim(to: Point, how: 'glide' | 'jump') {
    camera = clamped(to);
    lens[how](camera);
  }

  function reveal(id: string) {
    const card = layout?.nodes[id];
    if (!card) return;
    // Right edge first, then left, so a card wider than the map shows its start.
    aim({
      x: Math.min(Math.max(camera.x, card.x + card.w - map.columns), card.x),
      y: Math.min(Math.max(camera.y, card.y + card.h - map.rows), card.y),
    }, 'glide');
  }

  function centreOn(at: Point, how: 'glide' | 'jump') {
    aim({ x: at.x - Math.floor(map.columns / 2), y: at.y - Math.floor(map.rows / 2) }, how);
  }

  function select(id: string | null) {
    selected = id;
    if (id) reveal(id);
  }

  const ranked = (value: string) => (graph ? rankMatches(graph.draft, value, (id) => !!layout?.nodes[id]) : []);

  function find(value: string) {
    query = value;
    results = ranked(value);
    pick = 0;
    if (results[0]) select(results[0]);
  }

  function choose(step: 1 | -1) {
    if (!results.length) return;
    pick = (pick + step + results.length) % results.length;
    select(results[pick] ?? null);
  }

  function cycle(step: 1 | -1) {
    if (!graph || !layout) return;
    const members = view === null ? undefined : new Set(views()[view]?.nodes);
    const pool = graph.draft.nodes.map((n) => n.id).filter((id) => layout?.nodes[id] && (!members || members.has(id)));
    if (!pool.length) return;
    const at = selected ? pool.indexOf(selected) : -1;
    const next = at < 0 ? (step > 0 ? 0 : pool.length - 1) : (at + step + pool.length) % pool.length;
    select(pool[next] ?? null);
  }

  function nodeAt(x: number, y: number): string | null {
    if (!layout || !inside(area(map), x, y)) return null;
    const [cx, cy] = [x - map.x - centring.x + shown.x, y - map.y - centring.y + shown.y];
    return Object.entries(layout.nodes).find(([, card]) => inside(card, cx, cy))?.[0] ?? null;
  }

  function panBy(dx: number, dy: number) {
    aim({ x: camera.x + dx, y: camera.y + dy }, 'jump');
    return true;
  }

  const onOverview = (m: Mouse) => !!overviewFit && inside(area(overviewFit.rect), m.x, m.y);

  function mouse(m: Mouse): boolean {
    if (overviewFit && (steering || (m.action === 'press' && m.button === 'left' && onOverview(m)))) {
      if (m.action === 'release') steering = false;
      else {
        steering = true;
        centreOn(minimapCell(overviewFit, m.x, m.y), m.action === 'press' ? 'glide' : 'jump');
      }
      return true;
    }
    switch (m.action) {
      case 'move': {
        const over = onOverview(m) ? null : nodeAt(m.x, m.y);
        if (over === hovered) return false;
        hovered = over;
        return true;
      }
      case 'scroll-down': return panBy(0, PAN.wheelRows);
      case 'scroll-up': return panBy(0, -PAN.wheelRows);
      case 'scroll-right': return panBy(PAN.wheelColumns, 0);
      case 'scroll-left': return panBy(-PAN.wheelColumns, 0);
      case 'press':
        if (m.button !== 'left' || !inside(area(map), m.x, m.y)) return false;
        drag = { x: m.x, y: m.y, camera: { ...shown }, moved: false };
        return true;
      case 'drag':
        if (!drag) return false;
        drag.moved ||= m.x !== drag.x || m.y !== drag.y;
        aim({ x: drag.camera.x - (m.x - drag.x), y: drag.camera.y - (m.y - drag.y) }, 'jump');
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
    if (help) help = false;
    else if (searching) {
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
    else if (key.text === '?') help = true;
    else if (key.text === 'm') overview = !overview;
    else if (key.text === '/') {
      searching = true;
      query = '';
      results = [];
      beforeSearch = selected;
    } else if (key.text === '0') view = null;
    else if (/^[1-9]$/.test(key.text) && views()[Number(key.text) - 1]) {
      view = Number(key.text) - 1;
      selected = null;
      const first = views()[view]?.nodes[0];
      if (first) reveal(first);
    } else return false;
    return true;
  }

  function keys(key: Key): boolean {
    // Letters in a burst (an unbracketed paste, a split terminal reply) are data, never commands.
    if (key.name === 'char' && !key.alone) return false;
    pulseFrom = null;
    sweep = null;
    if (key.mouse) return mouse(key.mouse);
    if (matchesShortcut(key, 'ctrl+c')) {
      options.quit();
      return true;
    }
    if (key.name === 'escape') return back();
    if (help) {
      help = false;
      return true;
    }
    if (searching && (key.name === 'up' || key.name === 'down')) {
      choose(key.name === 'up' ? -1 : 1);
      return true;
    }
    return searching ? false : command(key);
  }

  /** The surface under what is drawn next: a style without a background of its own takes it. */
  let ground = surface.page;

  /** Paints `rect` and makes its color the ground for what is drawn on it. */
  function surfaceOf(frame: Frame, rect: Rect, color: string) {
    ground = color;
    paint(frame, rect, styleOf({ bg: color }));
  }

  /** Every string the app draws goes through here. */
  const put = (frame: Frame, x: number, y: number, value: string, style: CellStyle | null, clip?: Rect) =>
    text(frame, x, y, printable(value), styleOf(style?.bg ? style : { ...style, bg: ground }), clip);

  const frameBox = (frame: Frame, box: Rect, style: CellStyle) =>
    drawBox(frame.cells, box, { border: 'rounded', style: frame.styles.style(styleOf({ ...style, bg: ground })) });

  /** An overlay style on a raster cell keeps the cell's background, so the pulse and the ring never punch holes. */
  const grounded = new Map<CellStyle, Map<string | undefined, CellStyle>>();
  function onCell(over: CellStyle, under: CellStyle | null | undefined): CellStyle {
    let byBg = grounded.get(over);
    if (!byBg) grounded.set(over, (byBg = new Map()));
    let style = byBg.get(under?.bg);
    if (!style) byBg.set(under?.bg, (style = { ...over, bg: under?.bg }));
    return style;
  }

  function segments(frame: Frame, x: number, y: number, parts: Segment[], clip: Rect) {
    let at = x;
    for (const [value, style] of parts) at = put(frame, at, y, value, style, clip);
    return at;
  }

  /** Styles laid over the raster this frame, by cell: the pulse on focused edges and the hovered card's border. */
  function highlights(frame: Frame, r: Raster): Map<number, CellStyle> {
    const over = new Map<number, CellStyle>();
    if (!layout) return over;
    const { edges } = focus();
    if (selected && edges?.size) {
      pulseFrom ??= frame.time;
      const running = motion && frame.time - pulseFrom < PULSE.runsMs;
      const step = pulseStep(running, frame.time - pulseFrom);
      for (const id of edges) {
        const cells = routes.get(id) ?? [];
        for (let i = 1; i < cells.length - 1; i++) {
          const at = cells[i]!.y * r.w + cells[i]!.x;
          if (lit(i, step) && LINE_GLYPH.test(r.ch[at] ?? '')) over.set(at, onCell(glow, r.st[at]));
        }
      }
      if (running) frame.animate();
    }
    const card = hovered && hovered !== selected ? layout.nodes[hovered] : undefined;
    if (card) {
      const lift = (at: number) => over.set(at, onCell(ring, r.st[at]));
      for (let x = card.x; x < card.x + card.w; x++) {
        lift(card.y * r.w + x);
        lift((card.y + card.h - 1) * r.w + x);
      }
      for (let y = card.y; y < card.y + card.h; y++) {
        lift(y * r.w + card.x);
        lift(y * r.w + card.x + card.w - 1);
      }
    }
    return over;
  }

  function drawMap(frame: Frame) {
    surfaceOf(frame, map, surface.page);
    const r = raster();
    if (!r) return;
    const centre = (room: number, size: number) => Math.max(0, Math.floor((room - size) / 2));
    centring = { x: centre(map.columns, r.w), y: centre(map.rows, r.h) };
    shown = clamped(lens.update(frame));
    const over = highlights(frame, r);
    const band = sweep?.update(frame, map.columns + 2 * map.rows) ?? null;
    if (band === null) sweep = null;
    const columns = Math.min(map.columns, r.w);
    for (let row = 0; row < Math.min(map.rows, r.h); row++) {
      const base = (shown.y + row) * r.w + shown.x;
      // The sweep draws diagonals before `band`, lights the next SWEEP_BAND and hides the rest.
      const styleAt = (col: number) => {
        const d = col + 2 * row - (band ?? Infinity);
        if (d >= SWEEP_BAND) return undefined;
        return d >= 0 ? onCell(glow, r.st[base + col]) : (over.get(base + col) ?? r.st[base + col] ?? null);
      };
      for (let start = 0, end = 0; start < columns; start = end) {
        const style = styleAt(start);
        let run = '';
        // A wide character cut by the left edge leaves its second half, `''`, which must still take a column.
        for (end = start; end < columns && styleAt(end) === style; end++) {
          run += style === undefined ? ' ' : r.ch[base + end] || (end === start ? ' ' : '');
        }
        if (style !== undefined) put(frame, map.x + centring.x + start, map.y + centring.y + row, run, style, map);
      }
    }
  }

  function drawHeader(frame: Frame, columns: number) {
    const row: Rect = { x: 0, y: 0, columns, rows: 1 };
    surfaceOf(frame, row, surface.raised);
    const searchAt = columns - 1 - (searching ? SEARCH_FIELD + 2 : metrics.width('/ search'));
    const left: Rect = { ...row, columns: Math.max(0, searchAt - 2) };
    const draft = graph?.draft;
    let x = segments(frame, 1, 0, draft ? [[draft.title, strong], [`  ${draft.kind}`, muted]] : [['stackmap', strong]], left) + 2;
    for (const [i, v] of views().entries()) {
      const tab = metrics.truncate(` ${i + 1} ${v.label} `, left.columns - x - 1);
      if (metrics.width(tab) < MIN_TAB) break;
      x = put(frame, x + 1, 0, tab, i === view ? pill : muted, left);
    }
    if (!searching) {
      segments(frame, searchAt, 0, [['/', strong], [' search', muted]], row);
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
        onValueChange: find,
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
    surfaceOf(frame, { x: 0, y, columns, rows: 1 }, surface.raised);
    const hint = (key: string, action: string): Segment[] => [[key, strong], [` ${action}`, muted]];
    const hints: Segment[][] = searching
      ? [
          ...(query.trim() && !results.length ? [[['no match', palette.tone.error]] satisfies Segment[]] : []),
          ...(results.length > 1 ? [hint('↑↓', 'pick')] : []),
          hint('enter', 'keep'),
          hint('esc', 'cancel'),
        ]
      : [
          hint('tab', 'select'),
          [...hint('t', 'trace'), ...(trace ? ([[' ●', palette.selected]] satisfies Segment[]) : [])],
          hint('/', 'search'),
          ...(count ? [hint(count === 1 ? '1' : `1-${count}`, count === 1 ? 'view' : 'views')] : []),
          hint('?', 'keys'),
          hint('q', 'quit'),
        ];
    const report = status ?? hoverLine();
    const shown = report ? metrics.truncate(report, Math.max(0, columns - 2)) : '';
    const reportAt = columns - 1 - metrics.width(shown);
    const room = (shown ? reportAt - 2 : columns - 1) - 1;
    // Whole hints only: a hint cut in half reads as a different key.
    let x = 1;
    for (const [i, parts] of hints.entries()) {
      const segs: Segment[] = i ? [['   ', muted], ...parts] : parts;
      const width = segs.reduce((sum, [value]) => sum + metrics.width(value), 0);
      if (x - 1 + width > room) break;
      x = segments(frame, x, y, segs, { x: 0, y, columns: columns - 1, rows: 1 });
    }
    if (shown) put(frame, reportAt, y, shown, status ? muted : strong);
  }

  function hoverLine(): string | null {
    const n = hovered ? graph?.nodes.get(hovered) : undefined;
    if (!n || !graph) return null;
    return `${n.card.title} · ${n.type} · ←${graph.into.get(n.id)?.length ?? 0} →${graph.out.get(n.id)?.length ?? 0}`;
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
    const { accent, tile } = palette.card(n.type);
    return { title: [n.type, { fg: accent, bg: tile, bold: true }], lines };
  }

  function evidenceLines(draft: DiagramDraft, ev: Evidence): Line[] {
    const where = `${ev.file}${ev.line === undefined ? '' : `:${ev.line}`}`;
    const link = evidenceUrl(draft.source, ev);
    const lines: Line[] = [link ? { text: `${where} ↗`, style: { ...palette.link, link } } : { text: where, style: muted }];
    if (ev.note) lines.push({ text: `  ${ev.note}`, style: muted, wrap: true, hang: '  ' });
    return lines;
  }

  function drawInspector(frame: Frame, box: Rect) {
    surfaceOf(frame, box, surface.raised);
    const inner = frameBox(frame, box, rule);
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

  /** Where the overview goes this frame, or null when the whole map already fits. */
  function overviewBox(side: number, columns: number): Rect | null {
    if (!overview || !layout || (layout.width <= map.columns && layout.height <= map.rows)) return null;
    if (side) return { x: columns - side, y: map.y + map.rows - MINIMAP.rows, columns: side, rows: MINIMAP.rows };
    if (map.columns < MINIMAP.minMap.columns || map.rows < MINIMAP.minMap.rows) return null;
    const { columns: w, rows: h } = MINIMAP.floating;
    return { x: map.x + map.columns - w, y: map.y + map.rows - h, columns: w, rows: h };
  }

  function drawOverview(frame: Frame, box: Rect) {
    if (!layout) return;
    surfaceOf(frame, box, surface.raised);
    const inner = frameBox(frame, box, rule);
    put(frame, box.x + 2, box.y, ' overview ', heading, { ...box, columns: box.columns - 2, rows: 1 });
    overviewFit = fitMinimap(inner, layout);
    minimap.draw(frame, overviewFit, layout, focus(), { x: shown.x, y: shown.y, columns: map.columns, rows: map.rows });
  }

  function drawResults(frame: Frame, columns: number) {
    if (!searching || !results.length || !graph) return;
    const w = Math.min(RESULTS.columns, columns - 2);
    const visible = Math.min(results.length, RESULTS.rows);
    const box: Rect = { x: columns - w, y: 1, columns: w, rows: visible + 2 };
    surfaceOf(frame, box, surface.overlay);
    const inner = frameBox(frame, box, palette.group);
    put(frame, box.x + 2, box.y, ` ${results.length} found `, heading, { ...box, columns: box.columns - 2, rows: 1 });
    const first = Math.max(0, Math.min(pick - visible + 1, results.length - visible));
    const needle = printable(query.trim());
    for (let row = 0; row < visible; row++) {
      const index = first + row;
      const n = graph.nodes.get(results[index]!);
      if (!n) continue;
      const y = inner.y + row;
      const picked = index === pick;
      const line: Rect = { x: inner.x, y, columns: inner.columns, rows: 1 };
      surfaceOf(frame, line, picked ? surface.highlight : surface.overlay);
      const type = metrics.truncate(n.type, 12);
      const typeAt = inner.x + inner.columns - 1 - metrics.width(type);
      put(frame, inner.x, y, picked ? '›' : ' ', palette.selected, line);
      const titleClip: Rect = { ...line, columns: Math.max(0, typeAt - inner.x - 1) };
      const title = metrics.truncate(printable(n.card.title), titleClip.columns - 2);
      const on = (style: CellStyle) => styleOf({ ...style, bg: ground });
      drawMatches(frame, inner.x + 2, y, title, needle, on(picked ? strong : palette.text), titleClip, on({ ...palette.selected, underline: true }));
      put(frame, typeAt, y, type, { fg: palette.accent(n.type) }, line);
    }
  }

  function drawHelp(frame: Frame) {
    if (!help) return;
    const keyWidth = Math.max(...HELP.map(([k]) => metrics.width(k)));
    const actionWidth = Math.max(...HELP.map(([, a]) => metrics.width(a)));
    const w = Math.min(frame.rect.columns, keyWidth + actionWidth + 7);
    const h = Math.min(frame.rect.rows, HELP.length + 4);
    const box: Rect = { x: Math.max(0, Math.floor((frame.rect.columns - w) / 2)), y: Math.max(0, Math.floor((frame.rect.rows - h) / 2)), columns: w, rows: h };
    surfaceOf(frame, box, surface.overlay);
    const inner = frameBox(frame, box, palette.selected);
    put(frame, box.x + 2, box.y, ' keys ', palette.selected, { ...box, columns: box.columns - 2, rows: 1 });
    for (const [i, [k, action]] of HELP.entries()) {
      const y = inner.y + 1 + i;
      if (y >= inner.y + inner.rows) break;
      put(frame, inner.x + 1, y, k, strong, inner);
      put(frame, inner.x + 3 + keyWidth, y, action, muted, inner);
    }
  }

  function draw(frame: Frame) {
    const { columns, rows } = frame.rect;
    const side = columns >= INSPECTOR.minScreen ? INSPECTOR.columns : 0;
    map = { x: 0, y: 1, columns: columns - (side ? side + 1 : 0), rows: Math.max(0, rows - 2) };
    const fits = clamped(camera);
    if (fits.x !== camera.x || fits.y !== camera.y) aim(fits, 'jump');
    surfaceOf(frame, frame.rect, surface.page);
    drawMap(frame);
    const mini = overviewBox(side, columns);
    if (side) drawInspector(frame, { x: columns - side, y: 1, columns: side, rows: map.rows - (mini ? MINIMAP.rows : 0) });
    overviewFit = null;
    if (mini) drawOverview(frame, mini);
    drawHeader(frame, columns);
    drawFooter(frame, rows - 1, columns);
    drawResults(frame, columns);
    drawHelp(frame);
  }

  function show(next: CellLayout) {
    const openId = view === null ? undefined : views()[view]?.id;
    if (!layout) sweep = createSweep(motion);
    layout = next;
    graph = indexGraph(next.draft);
    routes = new Map(Object.entries(next.edges).map(([id, points]) => [id, routeCells(points)]));
    version++;
    const exists = (id: string | null) => (id && graph?.nodes.has(id) ? id : null);
    selected = exists(selected);
    beforeSearch = exists(beforeSearch);
    hovered = exists(hovered);
    results = ranked(query);
    pick = Math.max(0, results.indexOf(selected ?? ''));
    const reopened = views().findIndex((v) => v.id === openId);
    view = reopened < 0 ? null : reopened;
  }

  return {
    view: draw,
    theme,
    keys,
    show,
    report: (message) => {
      status = message;
    },
    snapshot: () => ({ selected, trace, view, searching, camera: { ...camera }, hovered, help }),
  };
}
