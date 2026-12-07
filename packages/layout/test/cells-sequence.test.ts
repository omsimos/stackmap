import type { DiagramDraft } from '@stackmap/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { asyncJob, cacheMiss } from '@stackmap/core/gallery';
import { layoutCells, type CellLayout, type TextMetrics } from '../src/index';

const ascii: TextMetrics = {
  width: (s) => [...s].length,
  truncate: (s, n) => ([...s].length <= n ? s : [...s].slice(0, Math.max(0, n - 1)).join('') + '…'),
};

const svc = (id: string) => ({ id, type: 'service' as const, card: { title: id } });
const selfCall: DiagramDraft = {
  kind: 'sequence',
  title: 't',
  nodes: ['a', 'b', 'c'].map(svc),
  edges: [
    { id: 'hi', from: 'a', to: 'b', label: 'hi' },
    { id: 'think', from: 'b', to: 'b', label: 'validate the whole request body' },
    { id: 'again', from: 'c', to: 'c', label: 'a long note from the last participant' },
    { id: 'bye', from: 'b', to: 'a', label: 'bye', kind: 'return' },
  ],
};

describe.each([
  ['cache miss', cacheMiss],
  ['async job', asyncJob],
  ['self-calls', selfCall],
])('%s', (_n, draft) => {
  let laid: CellLayout;
  beforeAll(async () => {
    laid = await layoutCells(draft, ascii);
  });
  const lifeline = (id: string) => laid.lifelines![id]!;

  it('draws messages top to bottom in draft order', () => {
    const ys = draft.edges.map((e) => laid.edges[e.id]![0]!.y);
    ys.slice(1).forEach((y, i) => expect(y, draft.edges[i + 1]!.id).toBeGreaterThan(ys[i]!));
  });

  it('draws each message flat from lifeline to lifeline', () => {
    for (const e of draft.edges.filter((x) => x.from !== x.to)) {
      const pts = laid.edges[e.id]!;
      expect(pts, e.id).toHaveLength(2);
      expect(pts[0]!.y).toBe(pts[1]!.y);
      expect([pts[0]!.x, pts[1]!.x]).toEqual([lifeline(e.from).x, lifeline(e.to).x]);
    }
  });

  it('draws a self-call as a loop', () => {
    for (const e of draft.edges.filter((x) => x.from === x.to)) {
      const pts = laid.edges[e.id]!;
      expect(pts, e.id).toHaveLength(4);
      expect([pts[0]!.x, pts.at(-1)!.x]).toEqual([lifeline(e.from).x, lifeline(e.from).x]);
    }
  });

  it('spaces lifelines to fit their labels', () => {
    const order = draft.nodes.map((n) => n.id);
    for (const e of draft.edges) {
      const [a, b] = [order.indexOf(e.from), order.indexOf(e.to)];
      if (Math.abs(a - b) !== 1) continue;
      const gap = Math.abs(lifeline(order[a]!).x - lifeline(order[b]!).x);
      expect(gap, e.id).toBeGreaterThanOrEqual(ascii.width(e.label ?? '') + 4);
    }
  });

  it('keeps a self-call label clear of the next lifeline and inside the layout', () => {
    const order = draft.nodes.map((n) => n.id);
    for (const e of draft.edges.filter((x) => x.from === x.to && x.label)) {
      const l = laid.labels[e.id]!;
      const end = l.x + ascii.width(l.text);
      const next = order[order.indexOf(e.from) + 1];
      if (next) expect(end + 1, e.id).toBeLessThan(lifeline(next).x);
      expect(end + 1, e.id).toBeLessThanOrEqual(laid.width);
      expect(l.text, e.id).toBe(e.label);
    }
  });

  it('runs lifelines past the last message', () => {
    const last = Math.max(...Object.values(laid.edges).flatMap((pts) => pts.map((p) => p.y)));
    for (const id of draft.nodes.map((n) => n.id)) expect(lifeline(id).bottom).toBeGreaterThan(last);
  });

  it('leaves groups and stages empty and labels no two cells alike', () => {
    expect(laid.groups).toEqual({});
    expect(laid.stages).toEqual({});
    const pills = Object.values(laid.labels).map((l) => ({ y: l.y, from: l.x - 1, to: l.x + ascii.width(l.text) }));
    pills.forEach((p, i) => pills.slice(i + 1).forEach((q) => expect(p.y !== q.y || p.to < q.from || q.to < p.from).toBe(true)));
  });

  it('gives the same layout twice', async () => expect(await layoutCells(draft, ascii)).toEqual(laid));
});
