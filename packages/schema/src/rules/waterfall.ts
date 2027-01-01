import { exactTime, formatTime, settled, spanEnd, timeUnit, type DiagramDraft, type DiagramEdge, type DiagramNode, type SpanTimes } from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { goesWith } from './fix-limits';

type Found = Omit<Diagnostic, 'severity'>;
const error = (found: Found): Diagnostic => ({ ...found, severity: 'error' });
const warning = (found: Found): Diagnostic => ({ ...found, severity: 'warning' });

const TIMES = ['start', 'duration'] as const;
const TIME_HINT = { start: 'when it begins, counted from the start of the whole', duration: 'how long it runs' };

interface Forest {
  /** the edge that starts a span, by its id */
  startedBy: Map<string, DiagramEdge>;
  /** edges that would start a span again, or start one it is inside of, by index */
  extra: Map<number, 'again' | 'inside itself'>;
}

/** What starts what, edge by edge: one that doesn't fit with those before it is left out, so removing it changes nothing else. */
function forestOf(edges: DiagramEdge[]): Forest {
  const startedBy: Forest['startedBy'] = new Map();
  const extra: Forest['extra'] = new Map();
  edges.forEach((e, i) => {
    if (isInside(startedBy, e.from, e.to)) extra.set(i, 'inside itself');
    else if (startedBy.has(e.to)) extra.set(i, 'again');
    else startedBy.set(e.to, e);
  });
  return { startedBy, extra };
}

/** Whether `span` is `around`, or anywhere inside it. */
function isInside(startedBy: Forest['startedBy'], span: string, around: string): boolean {
  let at: string | undefined = span;
  while (at !== undefined && at !== around) at = startedBy.get(at)?.from;
  return at !== undefined;
}

/** Whether an edge's end could be `id` and each span still be started once, by one it is not itself around. */
export function spanEndFits(d: DiagramDraft): (e: DiagramEdge, end: 'from' | 'to', id: string) => boolean {
  if (d.kind !== 'waterfall') return () => true;
  const { startedBy } = forestOf(d.edges);
  return (e, end, id) => (end === 'from' ? !isInside(startedBy, id, e.to) : !startedBy.has(id) && !isInside(startedBy, e.from, id));
}

/** Times belong to the spans of a waterfall, and every one of them has both. */
export function timeDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const timed = d.kind === 'waterfall';
  if (!timed && d.unit !== undefined)
    out.push(error({ code: 'semantics/time-for-kind', subject: '/unit', message: 'Only a waterfall has a time unit', evidence: { kind: d.kind }, allowedFixes: ['remove "unit"'] }));
  d.nodes.forEach((n, i) => {
    for (const field of TIMES) {
      if ((n[field] !== undefined) === timed) continue;
      out.push(
        error(
          timed
            ? { code: 'semantics/missing-time', subject: `/nodes/${i}`, message: `Span "${n.id}" has no "${field}"`, evidence: { id: n.id, field, unit: timeUnit(d) }, allowedFixes: [`add "${field}": ${TIME_HINT[field]}`] }
            : { code: 'semantics/time-for-kind', subject: `/nodes/${i}/${field}`, message: `Only the spans of a waterfall have a "${field}"`, evidence: { id: n.id, kind: d.kind }, allowedFixes: [`remove "${field}"`] },
        ),
      );
    }
  });
  return out;
}

const timesOf = (n: DiagramNode | undefined): SpanTimes | undefined => (n?.start === undefined || n.duration === undefined ? undefined : { start: n.start, duration: n.duration });

/** What starts what, and whether the times agree with it. */
export function waterfallDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const unit = timeUnit(d);
  const { startedBy, extra } = forestOf(d.edges);
  d.edges.forEach((e, i) => {
    if (e.kind === 'return')
      out.push(error({ code: 'semantics/edge-kind-for-kind', subject: `/edges/${i}/kind`, message: 'A span returns when its bar ends; a waterfall draws no replies', evidence: { id: e.id, kind: d.kind }, allowedFixes: ['remove "kind"'] }));
    if (e.label !== undefined)
      out.push(error({ code: 'semantics/edge-label-for-kind', subject: `/edges/${i}/label`, message: 'The edges of a waterfall show no label', evidence: { id: e.id, kind: d.kind }, allowedFixes: ['remove "label"'] }));
    const why = extra.get(i);
    if (!why) return;
    const message = why === 'again' ? `"${e.to}" is already started by "${startedBy.get(e.to)!.from}"; a span sits inside one other` : `"${e.to}" can't be started by "${e.from}", which is ${e.from === e.to ? 'the same span' : 'inside it'}`;
    out.push(error({ code: 'semantics/span-parent', subject: `/edges/${i}`, message, evidence: { id: e.id, from: e.from, to: e.to }, allowedFixes: [`remove the edge${goesWith(d, 'edges', e.id)}`] }));
  });

  // Until each span has one place, which spans are inside another is anyone's guess.
  if (extra.size) return out;

  const first = new Map(d.nodes.map((n) => [n.id, n] as const).reverse());
  const starts = [...startedBy.values()];
  d.nodes.forEach((n, i) => {
    const edge = startedBy.get(n.id);
    const parent = edge && first.get(edge.from);
    const [own, around] = [timesOf(n), timesOf(parent)];
    if (!own || !around || first.get(n.id) !== n) return;
    const children = starts.filter((e) => e.from === n.id);
    if (settled(own.start) < settled(around.start)) {
      const late = spanEnd({ start: around.start, duration: -own.start });
      out.push(
        warning({
          code: 'semantics/starts-before-parent',
          subject: `/nodes/${i}/start`,
          message: `"${n.id}" starts at ${exactTime(own.start, unit)}, before "${parent!.id}", which starts it, does at ${exactTime(around.start, unit)}`,
          evidence: { id: n.id, parent: parent!.id },
          allowedFixes: [children.length ? `add ${late} to the "start" of "${n.id}" and of every span inside it` : `set "start" to ${around.start}`],
        }),
      );
    }
    const until = spanEnd(around);
    if (edge!.kind !== 'async' && spanEnd(own) > until) {
      const fitting = spanEnd({ start: until, duration: -own.start });
      const holds = children.every((e) => {
        const child = timesOf(first.get(e.to));
        return e.kind === 'async' || !child || spanEnd(child) <= until;
      });
      out.push(
        warning({
          code: 'semantics/outlasts-parent',
          subject: `/nodes/${i}/duration`,
          message: `"${n.id}" ends at ${exactTime(spanEnd(own), unit)}, after "${parent!.id}", which waits for it, does at ${exactTime(until, unit)}`,
          evidence: { id: n.id, parent: parent!.id, edge: `/edges/${d.edges.indexOf(edge!)}` },
          allowedFixes: [`mark the edge "${edge!.id}" "kind": "async" if nothing waits for it`, ...(fitting >= 0 && holds ? [`set "duration" to ${fitting}`] : [])],
        }),
      );
    }
  });

  const spans = d.nodes.flatMap((n) => timesOf(n) ?? []);
  const begins = Math.min(...spans.map((s) => s.start));
  const ends = Math.max(...spans.map(spanEnd));
  if (spans.length === d.nodes.length && begins > ends / 2)
    out.push(
      warning({
        code: 'semantics/late-start',
        subject: '/nodes',
        message: `Nothing runs in the first ${formatTime(begins, unit)} of ${formatTime(ends, unit)}; times count from the start of the whole`,
        evidence: { start: begins, end: ends },
        allowedFixes: [`subtract ${begins} from every "start"`],
      }),
    );
  return out;
}
