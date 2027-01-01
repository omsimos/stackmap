import type { DiagramDraft, DiagramNode, TimeUnit } from './types';

/** When a span of a waterfall runs, in the diagram's unit. */
export interface SpanTimes {
  start: number;
  duration: number;
}

/** What times are in where a waterfall names no unit. */
export const DEFAULT_TIME_UNIT: TimeUnit = 'ms';

const MICROSECONDS: Record<TimeUnit, number> = { us: 1, ms: 1e3, s: 1e6, min: 6e7, h: 3.6e9, d: 8.64e10 };
const UNIT_SIGNS: Record<TimeUnit, string> = { us: 'µs', ms: 'ms', s: 's', min: 'min', h: 'h', d: 'd' };

/** Twelve digits keep every time an author writes and drop what floating point adds to it. */
export const settled = (n: number) => Number(n.toPrecision(12));
/** When a span of a valid waterfall runs. */
export const spanTimes = (n: DiagramNode): SpanTimes => ({ start: n.start!, duration: n.duration! });
export const spanEnd = ({ start, duration }: SpanTimes) => settled(start + duration);
export const convertTime = (value: number, from: TimeUnit, to: TimeUnit) => (from === to ? value : settled((value * MICROSECONDS[from]) / MICROSECONDS[to]));

/** The unit `value` reads best in: a thousand and more of a decimal one is the next one's. */
export function readableUnit(value: number, unit: TimeUnit): TimeUnit {
  if (unit === 'us' && value >= 1000) return readableUnit(convertTime(value, 'us', 'ms'), 'ms');
  return unit === 'ms' && value >= 1000 ? 's' : unit;
}

/** A time as the diagram shows it: three digits, in the unit it reads best in unless told which. */
export function formatTime(value: number, unit: TimeUnit, as: TimeUnit = readableUnit(value, unit)): string {
  const n = convertTime(value, unit, as);
  return `${n >= 100 ? Math.round(n) : Number(n.toPrecision(3))} ${UNIT_SIGNS[as]}`;
}

/** A time with every digit the author gave. */
export const exactTime = (value: number, unit: TimeUnit) => `${settled(value)} ${UNIT_SIGNS[unit]}`;

export const timeUnit = (d: Pick<DiagramDraft, 'unit'>): TimeUnit => d.unit ?? DEFAULT_TIME_UNIT;

export interface SpanRow {
  id: string;
  /** how many spans it is inside of */
  depth: number;
}

/** A waterfall's rows, top to bottom: each span above those it starts, and those in the order they start. */
export function spanRows(d: Pick<DiagramDraft, 'nodes' | 'edges'>): SpanRow[] {
  const startOf = new Map(d.nodes.map((n) => [n.id, n.start ?? 0]));
  const byStart = (ids: string[]) => ids.sort((a, b) => startOf.get(a)! - startOf.get(b)!);
  const children = new Map<string, string[]>();
  const held = new Set<string>();
  for (const e of d.edges) {
    if (held.has(e.to)) continue;
    held.add(e.to);
    children.set(e.from, [...(children.get(e.from) ?? []), e.to]);
  }
  const rows: SpanRow[] = [];
  const place = (id: string, depth: number) => {
    rows.push({ id, depth });
    for (const child of byStart(children.get(id) ?? [])) place(child, depth + 1);
  };
  for (const id of byStart(d.nodes.map((n) => n.id).filter((x) => !held.has(x)))) place(id, 0);
  return rows;
}

/** How long a span runs while none of those it started does. */
export function ownTime(d: Pick<DiagramDraft, 'nodes' | 'edges'>, id: string): number {
  const timesOf = (span: string) => spanTimes(d.nodes.find((n) => n.id === span)!);
  const { start, duration } = timesOf(id);
  const inside = d.edges
    .filter((e) => e.from === id)
    .map((e) => timesOf(e.to))
    .sort((a, b) => a.start - b.start);
  let [own, at] = [0, start];
  for (const child of inside) {
    own += Math.max(0, Math.min(child.start, start + duration) - at);
    at = Math.max(at, child.start + child.duration);
  }
  return settled(own + Math.max(0, start + duration - at));
}

/** What a span is of the whole it ran in. */
export interface SpanPart {
  /** of the time from 0 to the last end, from 0 to 1; left out where that is no time at all */
  share?: number;
  /** left out where it started no other */
  own?: number;
}

export function spanPart(d: Pick<DiagramDraft, 'nodes' | 'edges'>, id: string): SpanPart {
  const whole = Math.max(...d.nodes.map((n) => spanEnd(spanTimes(n))));
  const { duration } = spanTimes(d.nodes.find((n) => n.id === id)!);
  return { ...(whole > 0 ? { share: duration / whole } : {}), ...(d.edges.some((e) => e.from === id) ? { own: ownTime(d, id) } : {}) };
}

/** Where a time axis that runs from 0 to `end` is marked: about `count` round times, 0 among them. */
export function timeTicks(end: number, count: number): number[] {
  const rough = end / count;
  if (rough <= 0) return [0];
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => settled(m * power)).find((s) => s >= settled(rough))!;
  return Array.from({ length: Math.floor(settled(end / step)) + 1 }, (_, i) => settled(i * step));
}
