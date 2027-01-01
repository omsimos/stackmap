import { changeOf, formatTime, measureText, readableUnit, round, SPAN, spanEnd, spanRows, timeTicks, timeUnit, type DiagramChanges, type DiagramDraft, type DiagramNode, type LaidOutDiagram, type Point, type Rect, type WaterfallLayout } from '@stackmap/core';

// Waterfall layout: one row per span, each under the span that started it, with a rail of names on the left and
// the bars on one time axis on the right.

const PAD = 40;
const ROW_GAP = 8;
/** The axis labels, above the first row. */
const AXIS_HEAD = 32;
/** Between the names and the start of time. */
const RAIL_GAP = 28;
const AXIS_WIDTH = 720;
const TICKS = 8;
const BAR_HEIGHT = 18;
/** A span too short for the scale still shows. */
const MIN_BAR = 3;

/** How wide the text after a bar is: how long the span ran, and its tag. */
function labelWidth(n: DiagramNode, unit: ReturnType<typeof timeUnit>): number {
  const time = measureText(formatTime(n.duration!, unit), 'sans500tnum', SPAN.label.time);
  const tag = n.card.tag === undefined ? 0 : SPAN.label.gap + Math.min(SPAN.label.tag, measureText(n.card.tag, 'sans500', 11)) + 2 * SPAN.label.tagPad;
  return Math.ceil(time + tag);
}

/** Right after the bar, or after the earlier one where that is in the way. */
function labelX(bar: Rect, was: Rect | undefined, width: number): number {
  const x = bar.x + bar.width + SPAN.label.gap;
  const clear = !was || was.x + was.width <= bar.x + bar.width || was.x >= x + width + SPAN.label.gap;
  return clear ? x : was.x + was.width + SPAN.label.gap;
}

export function layoutWaterfall(draft: DiagramDraft, changes?: DiagramChanges['nodes']): LaidOutDiagram {
  const unit = timeUnit(draft);
  const byId = new Map(draft.nodes.map((n) => [n.id, n]));
  const rows = spanRows(draft);
  const earlier = rows.flatMap(({ id }) => changeOf(changes, id)?.was ?? []);
  const end = Math.max(...draft.nodes.map((n) => spanEnd({ start: n.start!, duration: n.duration! })), ...earlier.map(spanEnd));

  const deepest = Math.max(...rows.map((r) => r.depth));
  const tileX = (depth: number) => PAD + SPAN.padX + depth * SPAN.indent;
  const axisX = tileX(deepest) + SPAN.tile + SPAN.gap + SPAN.text + RAIL_GAP;
  const at = (time: number) => axisX + (end ? (time / end) * AXIS_WIDTH : 0);
  const top = PAD + AXIS_HEAD;
  const rowY = new Map(rows.map((r, i) => [r.id, top + i * (SPAN.height + ROW_GAP)]));
  const bottom = top + rows.length * (SPAN.height + ROW_GAP);

  const barOf = (id: string, start: number, duration: number): Rect => ({
    x: round(at(start)),
    y: rowY.get(id)! + (SPAN.height - BAR_HEIGHT) / 2,
    width: round(Math.max(MIN_BAR, at(start + duration) - at(start))),
    height: BAR_HEIGHT,
  });
  const spans: WaterfallLayout['spans'] = {};
  for (const { id, depth } of rows) {
    const n = byId.get(id)!;
    const bar = barOf(id, n.start!, n.duration!);
    const times = changeOf(changes, id)?.was;
    const was = times && barOf(id, times.start, times.duration);
    spans[id] = { depth, bar, ...(was && { was }), label: round(labelX(bar, was, labelWidth(n, unit))) };
  }

  // Every row is as wide as the widest, so that any of them can be picked along its whole length.
  const reach = rows.map(({ id }) => spans[id]!.label + labelWidth(byId.get(id)!, unit));
  const right = Math.ceil(Math.max(axisX + AXIS_WIDTH, ...reach)) + SPAN.padX;
  const nodes: Record<string, Rect> = {};
  for (const { id } of rows) nodes[id] = { x: PAD, y: rowY.get(id)!, width: right - PAD, height: SPAN.height };

  const edges: Record<string, Point[]> = {};
  for (const e of draft.edges) {
    const x = tileX(spans[e.from]!.depth) + SPAN.tile / 2;
    const y = rowY.get(e.to)! + SPAN.height / 2;
    edges[e.id] = [
      { x, y: rowY.get(e.from)! + (SPAN.height + SPAN.tile) / 2 },
      { x, y },
      { x: tileX(spans[e.to]!.depth), y },
    ];
  }

  const scale = readableUnit(end, unit);
  return {
    draft,
    nodes,
    groups: {},
    edges,
    waterfall: { axis: { top, bottom, ticks: timeTicks(end, TICKS).map((t) => ({ x: round(at(t)), label: formatTime(t, unit, scale) })) }, spans },
    bounds: { width: right + PAD, height: bottom - ROW_GAP + PAD },
  };
}
