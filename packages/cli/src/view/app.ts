import { createTransition, defaultTheme, drawBox, drawMatches, type Frame, Input, type Key, matchesShortcut, type Mouse, paint, type Rect, type StyleInput, text, type Theme, type Transition, wrap } from 'tui';
import type { DiagramDraft, DiagramEdge, DiagramNode, Evidence, NodeType, ThemeName } from '@stackmap/core';
import { routeCells, type CellDensity, type CellLayout, type CellPoint, type TextMetrics } from '@stackmap/layout';
import { createLens, createSweep, PING_MS, type Point, RIPPLE, SWEEP_BAND, type Sweep } from './motion';
import { mix, paletteFor, type CellStyle } from './palette';
import { printable, urlPath, urlWithoutControls } from './printable';
import { NO_FOCUS, rasterize, type Focus, type Raster } from './raster';
import { rankMatches } from './search';
import { createTraffic, type Lane } from './traffic';

export interface ViewAppOptions {
  theme: ThemeName;
  metrics: TextMetrics;
  quit: () => void;
  /** false: the camera jumps, the map opens at once and edges hold still, as a test needs */
  motion?: boolean;
  /** asks for the diagram laid out at `density`; the layout comes back through `show` */
  zoom?: (density: CellDensity) => void;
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
  /** packets running along edges this frame */
  packets: number;
  zoom: CellDensity;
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

const INSPECTOR = { columns: 40, minScreen: 100 } as const;
/** Room between the map's frame and the map, so cards never touch the border. */
const PAD = { columns: 2, rows: 1 } as const;
/** Room between the inspector's frame and its text. */
const INSET = { columns: 2, rows: 1 } as const;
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
const BORDER_GLYPH = /^[─│╭╮╰╯├┤┬┴┼]$/;
const BLANK_GLYPH = /^[ ·]$/;
/** A packet is a glint on its line: the line takes the source's color, fading back over `TAIL` cells behind it. */
const TAIL = 6;
/** Steps a fading color takes, so a frame's styles stay few. */
const SHADES = 6;
/** The inspector's type bars: label columns, and how many types get one. */
const BARS = { label: 10, most: 6 } as const;
const COUNT_MS = 650;

const HELP: [keys: string, action: string][] = [
  ['tab  shift+tab', 'select the next or last node'],
  ['click', 'select · drag to pan · wheel scrolls'],
  ['t', 'trace everything upstream and downstream'],
  ['/', 'search · ↑↓ pick · enter keep'],
  ['1-9  0', 'open a view · show everything'],
  ['arrows', 'pan · shift moves 4 at a time'],
  ['-  =', 'zoom out to titles only · zoom back in'],
  ['scrollbars', 'click or drag to pan'],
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
interface Line { text: string; style: CellStyle; wrap?: boolean; hang?: string; parts?: Segment[] }

export function createViewApp(options: ViewAppOptions): ViewApp {
  const palette = paletteFor(options.theme);
  const { metrics } = options;
  const motion = options.motion ?? true;
  const lens = createLens(motion);
  const traffic = createTraffic(motion);
  const muted = palette.muted;
  const heading: CellStyle = { ...palette.muted, bold: true };
  const strong: CellStyle = { ...palette.text, bold: true };
  const { surface } = palette;
  const pill: CellStyle = { fg: surface.onPill, bg: surface.pill, bold: true };
  /** halfway between a rule and muted text: a frame that holds its notches without crowding the map */
  const rule: CellStyle = { fg: mix(surface.rule, palette.muted.fg!, 0.35) };
  const glow: CellStyle = { ...palette.selected };
  const ring: CellStyle = { ...palette.text, bold: true };
  const track: CellStyle = { fg: surface.rule };
  const hotkey: CellStyle = { fg: palette.brand, bold: true };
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
  /** set until the first frame with a map aims the camera at the diagram's first card */
  let opening = false;
  let density: CellDensity = 'full';
  /** set while a zoom's layout is on its way, so its arrival keeps the selection in view */
  let zooming = false;
  let hovered: string | null = null;
  let help = false;
  /** the map's scrollbars this frame, each null while the map fits that way */
  let bars: { v: Rect | null; h: Rect | null } = { v: null, h: null };
  let steering: 'v' | 'h' | null = null;
  let results: string[] = [];
  let pick = 0;
  let routes = new Map<string, CellPoint[]>();
  let lanesKey = '';
  let packets = 0;
  /** the last packet to land on each card, by frame time */
  const pings = new Map<string, { from: string; time: number }>();
  /** the ring spreading from a newly selected card; a null start asks the next frame to start it */
  let ripple: { id: string; start: number | null } | null = null;
  const counts = new Map<string, { target: number; shown: Transition }>();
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

  const focusKey = () => `${selected}|${trace}|${view}|${version}`;

  function raster(): Raster | null {
    if (!layout) return null;
    const key = focusKey();
    if (cache?.key !== key) cache = { key, raster: rasterize(layout, palette, focus(), metrics, true) };
    return cache.raster;
  }

  /** The camera's reach on one axis: half a window past either end when the map overflows it, so an end card can sit mid-screen. */
  function reach(size: number, view: number): [low: number, high: number] {
    if (size <= view) return [0, 0];
    const half = Math.floor(view / 2);
    return [-half, size - view + half];
  }

  function clamped({ x, y }: Point): Point {
    const [w, h] = layout ? [layout.width, layout.height] : [0, 0];
    const fit = (at: number, [low, high]: [number, number]) => Math.max(low, Math.min(at, high));
    return { x: fit(x, reach(w, map.columns)), y: fit(y, reach(h, map.rows)) };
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

  function select(id: string | null) {
    if (id && id !== selected && motion) ripple = { id, start: null };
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

  const barAt = (m: Mouse) => (bars.v && inside(area(bars.v), m.x, m.y) ? 'v' : bars.h && inside(area(bars.h), m.x, m.y) ? 'h' : null);

  function mouse(m: Mouse): boolean {
    const bar = steering ?? (m.action === 'press' && m.button === 'left' ? barAt(m) : null);
    if (bar) {
      if (m.action === 'release') steering = null;
      else {
        steering = bar;
        scrollTo(bar, m);
      }
      return true;
    }
    switch (m.action) {
      case 'move': {
        const over = nodeAt(m.x, m.y);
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
    else if (key.text === '/') {
      searching = true;
      query = '';
      results = [];
      beforeSearch = selected;
    } else if (key.text === '-' || key.text === '=' || key.text === '+') {
      const next: CellDensity = key.text === '-' ? 'compact' : 'full';
      if (next === density) return true;
      density = next;
      zooming = true;
      options.zoom?.(next);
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
    traffic.wake();
    sweep = null;
    opening = false;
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

  /** `from` moved `amount` of the way to `to`, in `SHADES` steps; cached, so a fade makes few styles. */
  const shades = new Map<string, CellStyle>();
  function shade(from: string, to: string | undefined, amount: number, bold = true): CellStyle {
    const step = Math.round(Math.max(0, Math.min(1, amount)) * SHADES);
    const key = `${from}${to}${step}${bold}`;
    let style = shades.get(key);
    if (!style) shades.set(key, (style = { fg: to ? mix(from, to, step / SHADES) : from, bold }));
    return style;
  }

  const packetColor = (lane: Lane) => palette.accent(graph?.nodes.get(lane.from)?.type ?? 'external');

  /** Runs packets on the edges in focus, or on every edge when nothing is. */
  function lanes(): Lane[] {
    if (!graph) return [];
    const { edges } = focus();
    return graph.draft.edges.flatMap((e) => {
      const length = routes.get(e.id)?.length ?? 0;
      return length >= 3 && (!edges || edges.has(e.id)) ? [{ id: e.id, from: e.from, to: e.to, length, kind: e.kind ?? 'sync' }] : [];
    });
  }

  /** Cells laid over the raster this frame: packets on the edges, pings, the selection's ripple and the hover ring. */
  function highlights(frame: Frame, r: Raster): Map<number, { ch?: string; st: CellStyle }> {
    const over = new Map<number, { ch?: string; st: CellStyle }>();
    if (!layout) return over;
    if (lanesKey !== focusKey()) {
      lanesKey = focusKey();
      traffic.route(lanes());
    }
    const moving = traffic.update(frame);
    packets = moving.packets.length;
    for (const a of moving.arrivals) pings.set(a.node, { from: a.from, time: frame.time });
    const heads = new Set<number>();
    for (const { lane, at } of moving.packets) {
      const cells = routes.get(lane.id) ?? [];
      const color = packetColor(lane);
      const head = Math.floor(at);
      for (let back = TAIL; back >= 0; back--) {
        const cell = cells[head - back];
        if (!cell || head - back < 1 || head - back >= cells.length - 1) continue;
        const i = cell.y * r.w + cell.x;
        if (!LINE_GLYPH.test(r.ch[i] ?? '') || heads.has(i)) continue;
        if (!back) heads.add(i);
        over.set(i, { st: onCell(shade(color, r.st[i]?.fg, back / (TAIL + 1)), r.st[i]) });
      }
    }
    const border = (card: { x: number; y: number; w: number; h: number }, paint: (i: number) => void) => {
      for (let x = card.x; x < card.x + card.w; x++) {
        paint(card.y * r.w + x);
        paint((card.y + card.h - 1) * r.w + x);
      }
      for (let y = card.y + 1; y < card.y + card.h - 1; y++) {
        paint(y * r.w + card.x);
        paint(y * r.w + card.x + card.w - 1);
      }
    };
    for (const [id, ping] of pings) {
      const age = (frame.time - ping.time) / PING_MS;
      const card = layout.nodes[id];
      if (age >= 1 || !card) {
        pings.delete(id);
        continue;
      }
      const color = palette.accent(graph?.nodes.get(ping.from)?.type ?? 'external');
      border(card, (i) => {
        if (BORDER_GLYPH.test(r.ch[i] ?? '')) over.set(i, { st: onCell(shade(color, r.st[i]?.fg, age), r.st[i]) });
      });
    }
    if (ripple && ripple.id === selected) {
      ripple.start ??= frame.time;
      const age = (frame.time - ripple.start) / RIPPLE.ms;
      const card = layout.nodes[ripple.id];
      if (age < 1 && card) {
        const reach = 1 + Math.floor(age * RIPPLE.reach);
        const wave = { x: card.x - 2 * reach, y: card.y - reach, w: card.w + 4 * reach, h: card.h + 2 * reach };
        const style = shade(palette.selected.fg!, surface.page, age);
        const corners = new Map([
          [wave.y * r.w + wave.x, '╭'],
          [wave.y * r.w + wave.x + wave.w - 1, '╮'],
          [(wave.y + wave.h - 1) * r.w + wave.x, '╰'],
          [(wave.y + wave.h - 1) * r.w + wave.x + wave.w - 1, '╯'],
        ]);
        const inMap = (i: number, x: number) => x >= 0 && x < r.w && i >= 0 && i < r.ch.length;
        for (let x = wave.x; x < wave.x + wave.w; x++) {
          for (const y of [wave.y, wave.y + wave.h - 1]) {
            const i = y * r.w + x;
            if (inMap(i, x) && BLANK_GLYPH.test(r.ch[i] ?? '')) over.set(i, { ch: corners.get(i) ?? '─', st: onCell(style, r.st[i]) });
          }
        }
        for (let y = wave.y + 1; y < wave.y + wave.h - 1; y++) {
          for (const x of [wave.x, wave.x + wave.w - 1]) {
            const i = y * r.w + x;
            if (inMap(i, x) && BLANK_GLYPH.test(r.ch[i] ?? '')) over.set(i, { ch: '│', st: onCell(style, r.st[i]) });
          }
        }
      } else ripple = null;
    }
    if (pings.size || ripple) frame.animate();
    const card = hovered && hovered !== selected ? layout.nodes[hovered] : undefined;
    if (card) border(card, (i) => over.set(i, { st: onCell(ring, r.st[i]) }));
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
    // Past the map's ends the camera shows bare page: only the columns and rows over the raster are drawn.
    const [first, columns] = [Math.max(0, -shown.x), Math.min(map.columns, r.w - shown.x)];
    for (let row = Math.max(0, -shown.y); row < Math.min(map.rows, r.h - shown.y); row++) {
      const base = (shown.y + row) * r.w + shown.x;
      // The sweep draws diagonals before `band`, lights the next SWEEP_BAND and hides the rest.
      const styleAt = (col: number) => {
        const d = col + 2 * row - (band ?? Infinity);
        if (d >= SWEEP_BAND) return undefined;
        return d >= 0 ? onCell(glow, r.st[base + col]) : (over.get(base + col)?.st ?? r.st[base + col] ?? null);
      };
      for (let start = first, end = first; start < columns; start = end) {
        const style = styleAt(start);
        let run = '';
        // A wide character cut by the left edge leaves its second half, `''`, which must still take a column.
        for (end = start; end < columns && styleAt(end) === style; end++) {
          run += style === undefined ? ' ' : (over.get(base + end)?.ch ?? r.ch[base + end]) || (end === start ? ' ' : '');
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
      if (i === view) x = put(frame, x + 1, 0, tab, pill, left);
      else {
        const digit = String(i + 1);
        x = segments(frame, x + 1, 0, [[' ', muted], [digit, hotkey], [tab.slice(1 + digit.length), muted]], left);
      }
    }
    if (!searching) {
      segments(frame, searchAt, 0, hint('/', 'search'), row);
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

  /** A shortcut as btop shows one: the key picked out, inside its word when the word starts with it. */
  const hint = (key: string, action: string): Segment[] =>
    /^\w$/.test(key) && action.startsWith(key) ? [[key, hotkey], [action.slice(1), muted]] : [[key, hotkey], [` ${action}`, muted]];

  const width = (parts: Segment[]) => parts.reduce((sum, [value]) => sum + metrics.width(value), 0);

  /**
   * Cuts `chips` into a border row from `x`, each between notches, while they fit before `limit`; `align` right
   * ends them at `limit`. Whole chips only: a hint cut in half reads as a different key.
   */
  function notches(frame: Frame, x: number, y: number, chips: Segment[][], edge: 'top' | 'bottom', limit: number, align: 'left' | 'right' = 'left') {
    const [open, close] = edge === 'top' ? ['┐', '┌'] : ['┘', '└'];
    const fitting: Segment[][] = [];
    let used = 0;
    for (const parts of chips) {
      const w = width(parts) + 2 + (fitting.length ? 1 : 0);
      if (x + used + w > limit) break;
      fitting.push(parts);
      used += w;
    }
    let at = align === 'right' ? limit - used : x;
    for (const parts of fitting) at = segments(frame, at, y, [[open, rule], ...parts, [close, rule]], { x: 0, y, columns: limit, rows: 1 }) + 1;
  }

  /** The map's frame: its shortcuts cut into the top and bottom, its scrollbars on the right and bottom. */
  function drawMapFrame(frame: Frame, box: Rect) {
    ground = surface.page;
    frameBox(frame, box, rule);
    drawScrollbars(frame, box);
    const count = views().length;
    const top = box.y;
    const bottom = box.y + box.rows - 1;
    const end = box.x + box.columns - 2;
    if (searching) {
      notches(frame, box.x + 2, top, [
        ...(query.trim() && !results.length ? [[['no match', palette.tone.error]] satisfies Segment[]] : []),
        ...(results.length > 1 ? [hint('↑↓', 'pick')] : []),
        hint('enter', 'keep'),
        hint('esc', 'cancel'),
      ], 'top', end);
      return;
    }
    const right = [hint('?', 'keys'), hint('q', 'quit')];
    const rightWidth = right.reduce((sum, parts) => sum + width(parts) + 3, 0);
    notches(frame, box.x + 2, top, [
      [...hint('t', 'trace'), ...(trace ? ([[' ●', palette.selected]] satisfies Segment[]) : [])],
      ...(count ? [hint(count === 1 ? '1' : `1-${count}`, count === 1 ? 'view' : 'views')] : []),
    ], 'top', end - rightWidth - 1);
    notches(frame, box.x + 2, top, right, 'top', end, 'right');
    const report = status ?? hoverLine();
    const shown = report ? metrics.truncate(report, Math.max(0, box.columns - 6)) : '';
    const reportWidth = shown ? metrics.width(shown) + 3 : 0;
    notches(frame, box.x + 2, bottom, [
      hint('tab', 'select'),
      hint('←↑↓→', 'pan'),
      density === 'full' ? hint('-', 'zoom out') : hint('=', 'zoom in'),
      ...(selected || view !== null ? [hint('esc', 'back')] : []),
    ], 'bottom', end - reportWidth - 1);
    if (shown) notches(frame, box.x + 2, bottom, [[[shown, status ? muted : strong]]], 'bottom', end, 'right');
  }

  function hoverLine(): string | null {
    const n = hovered ? graph?.nodes.get(hovered) : undefined;
    if (!n || !graph) return null;
    return `${n.card.title} · ${n.type} · ←${graph.into.get(n.id)?.length ?? 0} →${graph.out.get(n.id)?.length ?? 0}`;
  }

  /** A number that counts its way to `target` when it changes. */
  function count(key: string, target: number, frame: Frame): number {
    if (!motion) return target;
    let entry = counts.get(key);
    if (!entry) counts.set(key, (entry = { target: 0, shown: createTransition(0, { duration: COUNT_MS }) }));
    if (entry.target !== target) {
      entry.target = target;
      entry.shown.to(target);
    }
    return Math.round(entry.shown.update(frame));
  }

  /** A thin bar for each type, as long as its share of all the nodes. */
  function typeBars(frame: Frame, nodes: DiagramNode[], columns: number): Line[] {
    const tally = new Map<NodeType, number>();
    for (const n of nodes) tally.set(n.type, (tally.get(n.type) ?? 0) + 1);
    const types = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, BARS.most);
    const label = Math.min(BARS.label, Math.max(0, ...types.map(([type]) => metrics.width(type))));
    const digits = String(types[0]?.[1] ?? 0).length;
    const width = Math.max(1, columns - label - digits - 2);
    return types.map(([type, n]): Line => {
      const accent = palette.accent(type);
      const lit = Math.max(1, Math.round((count(`type:${type}`, n, frame) / Math.max(1, nodes.length)) * width));
      return {
        text: '',
        style: muted,
        parts: [
          [metrics.truncate(type, label).padEnd(label), { fg: accent }],
          [' ', muted],
          ['━'.repeat(lit), { fg: accent }],
          ['━'.repeat(Math.max(0, width - lit)), track],
          [` ${String(n).padStart(digits)}`, muted],
        ],
      };
    });
  }

  /** Every node in scope, as the dashboard lists its rows: a dot in its type's color, its title, its type. */
  function nodeList(nodes: DiagramNode[], columns: number): Line[] {
    return nodes.map((n): Line => {
      const type = metrics.truncate(n.type, BARS.label);
      const room = Math.max(0, columns - metrics.width(type) - 3);
      const title = metrics.truncate(printable(n.card.title), room);
      return {
        text: '',
        style: muted,
        parts: [
          ['● ', { fg: palette.accent(n.type) }],
          [title + ' '.repeat(Math.max(0, room - metrics.width(title))), n.id === hovered ? strong : palette.text],
          [` ${type}`, muted],
        ],
      };
    });
  }

  function inspectorLines(frame: Frame, columns: number): { title: Segment | null; lines: Line[] } {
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
      const members = open ? new Set(open.nodes) : null;
      const nodes = members ? draft.nodes.filter((n) => members.has(n.id)) : draft.nodes;
      const edges = members ? viewFocus(graph, open!.nodes).edges!.size : draft.edges.length;
      gap();
      lines.push({ text: `${nodes.length} nodes · ${edges} edges`, style: muted });
      gap();
      lines.push(...typeBars(frame, nodes, columns));
      for (const note of draft.notes ?? []) {
        gap();
        lines.push({ text: note.title, style: heading, wrap: true });
        for (const item of note.items) lines.push({ text: `• ${item}`, style: muted, wrap: true, hang: '  ' });
      }
      gap();
      lines.push({ text: `Nodes ${nodes.length}`, style: heading });
      lines.push(...nodeList(nodes, columns));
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
    const pane: Rect = { x: inner.x + INSET.columns, y: inner.y + INSET.rows, columns: Math.max(0, inner.columns - 2 * INSET.columns), rows: Math.max(0, inner.rows - 2 * INSET.rows) };
    const { title, lines } = inspectorLines(frame, pane.columns);
    if (title) put(frame, box.x + 2, box.y, ` ${title[0]} `, title[1], { ...box, columns: box.columns - 2, rows: 1 });
    let y = pane.y;
    for (const line of lines) {
      if (line.parts) {
        if (y >= pane.y + pane.rows) return;
        segments(frame, pane.x, y++, line.parts, pane);
        continue;
      }
      const hang = line.hang ?? '';
      const rows = line.wrap && line.text ? wrap(line.text, pane.columns - metrics.width(hang)) : [line.text];
      for (const [i, row] of rows.entries()) {
        if (y >= pane.y + pane.rows) return;
        const value = i === 0 ? row : hang + row.trimStart();
        put(frame, pane.x, y++, metrics.truncate(value, pane.columns), line.style, pane);
      }
    }
  }

  /** A scrollbar's thumb on a track `length` long, for a `view` of a map `total` long with the camera at `at`. */
  function thumb(length: number, view: number, total: number, at: number) {
    const [low, high] = reach(total, view);
    const size = Math.max(1, Math.min(length, Math.round((length * view) / (high - low + view))));
    return { size, pos: high > low ? Math.round(((length - size) * (at - low)) / (high - low)) : 0 };
  }

  /** Thumbs on the frame's right border and in the padding under the map, as long as the share of the map on screen. */
  function drawScrollbars(frame: Frame, box: Rect) {
    if (!layout) return;
    if (bars.v) {
      const { size, pos } = thumb(bars.v.rows, map.rows, layout.height, shown.y);
      for (let i = pos; i < pos + size; i++) put(frame, bars.v.x, bars.v.y + i, '┃', muted, box);
    }
    if (bars.h) {
      const { size, pos } = thumb(bars.h.columns, map.columns, layout.width, shown.x);
      put(frame, bars.h.x + pos, bars.h.y, '━'.repeat(size), muted, box);
    }
  }

  /** Pans so the thumb of the bar under the mouse centres on it, as dragging a scrollbar does. */
  function scrollTo(axis: 'v' | 'h', m: Mouse) {
    const bar = bars[axis];
    if (!bar || !layout) return;
    const [length, view, total, at] =
      axis === 'v' ? [bar.rows, map.rows, layout.height, m.y - bar.y] : [bar.columns, map.columns, layout.width, m.x - bar.x];
    const { size } = thumb(length, view, total, 0);
    const share = Math.max(0, Math.min(1, (at - size / 2) / Math.max(1, length - size)));
    const [low, high] = reach(total, view);
    const to = low + Math.round(share * (high - low));
    aim(axis === 'v' ? { x: camera.x, y: to } : { x: to, y: camera.y }, m.action === 'press' ? 'glide' : 'jump');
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
    const box: Rect = { x: 0, y: 1, columns: columns - (side ? side + 1 : 0), rows: Math.max(0, rows - 1) };
    map = { x: box.x + 1 + PAD.columns, y: box.y + 1 + PAD.rows, columns: Math.max(0, box.columns - 2 - 2 * PAD.columns), rows: Math.max(0, box.rows - 2 - 2 * PAD.rows) };
    bars = {
      v: layout && layout.height > map.rows ? { x: box.x + box.columns - 1, y: map.y, columns: 1, rows: map.rows } : null,
      h: layout && layout.width > map.columns ? { x: map.x, y: map.y + map.rows, columns: map.columns, rows: 1 } : null,
    };
    const first = opening && layout ? layout.nodes[layout.draft.nodes[0]?.id ?? ''] : undefined;
    // A wide map's top-left corner is often empty: open across from the first card instead.
    // It opens inside the map, not in the room the camera has past its ends.
    if (first && layout) aim({ x: Math.max(0, Math.min(first.x + Math.floor((first.w - map.columns) / 2), layout.width - map.columns)), y: 0 }, 'jump');
    opening = false;
    const fits = clamped(camera);
    if (fits.x !== camera.x || fits.y !== camera.y) aim(fits, 'jump');
    surfaceOf(frame, frame.rect, surface.page);
    drawMap(frame);
    drawMapFrame(frame, box);
    if (side) drawInspector(frame, { x: columns - side, y: 1, columns: side, rows: rows - 1 });
    drawHeader(frame, columns);
    drawResults(frame, columns);
    drawHelp(frame);
  }

  function show(next: CellLayout) {
    const openId = view === null ? undefined : views()[view]?.id;
    if (!layout) {
      sweep = createSweep(motion);
      opening = true;
    }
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
    if (zooming) {
      zooming = false;
      if (selected) reveal(selected);
      else opening = true;
    }
  }

  return {
    view: draw,
    theme,
    keys,
    show,
    report: (message) => {
      status = message;
    },
    snapshot: () => ({ selected, trace, view, searching, camera: { ...camera }, hovered, help, packets, zoom: density }),
  };
}
