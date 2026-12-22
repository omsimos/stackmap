import type { DiagramDraft, LaidOutDiagram, Rect } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { labelWidth, placeLabels } from '../src/labels';
import { GROUP_LABEL, LANE_HEAD, layoutLanes } from '../src/lanes';
import { fanIntoGroup, laneDraft, TITLE_TEXT } from './lanes-arbitrary';
import { box, crosses, flaws, holds, overlaps, pill, portRuns, runLength, runsOf, sharedLength, spanOf } from './routes-geometry';

const PHASE_HEADER_BOTTOM = 80;
const TWO_STUBS = 40;
const WIDEST_GUTTER = 176;
const START_MARKER = 28;
/** Five to a side, less the one a start marker covers. */
const PORTS_LEFT_AND_RIGHT = 9;

const holdsFor = (rule: (d: DiagramDraft, out: LaidOutDiagram) => void, size = { nodes: 9, edges: 14 }, numRuns = 300) =>
  fc.assert(
    fc.property(laneDraft(size), (d) => rule(d, layoutLanes(d))),
    { numRuns },
  );
const pairs = <T>(list: T[]) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b] as const));
const shortText = fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz '), minLength: 1, maxLength: 12 }).filter((t) => t.trim() === t);
type Ends = { from: string; to: string };
const betweenTwoCards = (e: Ends) => e.from !== e.to;
const shareNoEnd = (a: Ends, b: Ends) => a.from !== b.from && a.to !== b.to;

describe('lanes', () => {
  it('hold their cards beside the rail and their groups whole, one lane under the other', () =>
    holdsFor((d, out) => {
      const lanes = d.lanes!.map((l) => out.lanes![l.id]!);
      lanes.slice(1).forEach((lane, i) => expect(lane.y).toBeGreaterThan(lanes[i]!.y + lanes[i]!.height));
      for (const n of d.nodes) {
        const lane = out.lanes![n.lane!]!;
        expect(holds({ ...lane, x: lane.x + LANE_HEAD, width: lane.width - LANE_HEAD }, out.nodes[n.id]!), n.id).toBe(true);
        if (!n.group) continue;
        const group = out.groups[n.group]!;
        expect(holds({ ...group, y: group.y + GROUP_LABEL, height: group.height - GROUP_LABEL }, out.nodes[n.id]!), `${n.id} in ${n.group}`).toBe(true);
        expect(holds(lane, group), `${n.group} in ${n.lane}`).toBe(true);
      }
    }));

  it('leave room for two port stubs between any two cards of a column', () =>
    holdsFor((_d, out) => {
      for (const [a, b] of pairs(Object.values(out.nodes))) {
        if (a.x + a.width <= b.x || b.x + b.width <= a.x) continue;
        expect(Math.max(a.y, b.y) - Math.min(a.y + a.height, b.y + b.height)).toBeGreaterThanOrEqual(TWO_STUBS);
      }
    }));

  it('put the phase headers side by side, in draft order', () =>
    holdsFor((d, out) => {
      const headers = (d.phases ?? []).map((p) => out.phases![p.id]!);
      for (const h of headers) expect(h.width).toBeGreaterThan(0);
      headers.slice(1).forEach((h, i) => expect(h.x).toBeGreaterThanOrEqual(headers[i]!.x + headers[i]!.width));
    }));

  it('are laid out the same twice, leaving the draft as it was', () =>
    fc.assert(
      fc.property(laneDraft({ nodes: 9, edges: 14 }), (d) => {
        const before = structuredClone(d);
        const out = layoutLanes(d);
        expect(d).toEqual(before);
        expect(layoutLanes(before)).toEqual(out);
      }),
      { numRuns: 100 },
    ));
});

describe('lane routes', () => {
  it('are clean lines with an arrowhead of straight run at both ends, inside the diagram', () =>
    holdsFor((d, out) => {
      for (const e of d.edges) {
        const route = out.edges[e.id]!;
        expect(flaws(route), e.id).toEqual([]);
        for (const run of portRuns(route)) expect(runLength(run), e.id).toBeGreaterThanOrEqual(12);
        expect(holds(box(out.bounds), spanOf(route)), e.id).toBe(true);
      }
    }));

  it('stay inside the diagram, however many leave one card', () =>
    fc.assert(
      fc.property(laneDraft({ nodes: 2, edges: 40 }, { nodes: 1, edges: 20 }), (d) => {
        const out = layoutLanes(d);
        for (const e of d.edges) expect(holds(box(out.bounds), spanOf(out.edges[e.id]!)), e.id).toBe(true);
      }),
      { numRuns: 100, endOnFailure: true },
    ));

  it('never cross a card', () =>
    holdsFor((d, out) => {
      for (const e of d.edges) for (const run of runsOf(out.edges[e.id]!)) for (const card of Object.values(out.nodes)) expect(crosses(run, card), e.id).toBe(false);
    }));

  it('never cross the label of a lane, the title of a group or the marker of a start state', () =>
    fc.assert(
      fc.property(laneDraft({ nodes: 12, edges: 12 }, { nodes: 5, edges: 4 }), (d) => {
        const out = layoutLanes(d);
        const marks: Rect[] = [
          ...Object.values(out.lanes!).map((l) => ({ ...l, width: LANE_HEAD - 28 })),
          ...(d.groups ?? []).map((g) => ({ x: out.groups[g.id]!.x, y: out.groups[g.id]!.y + 4, width: labelWidth(g.label) + 24, height: GROUP_LABEL - 8 })),
          ...d.nodes.filter((n) => n.type === 'start').map(({ id }) => ({ x: out.nodes[id]!.x - START_MARKER, y: out.nodes[id]!.y + out.nodes[id]!.height / 2 - 8, width: START_MARKER, height: 16 })),
        ];
        for (const e of d.edges) for (const run of runsOf(out.edges[e.id]!)) for (const mark of marks) expect(crosses(run, mark), e.id).toBe(false);
      }),
      { numRuns: 500 },
    ));

  it('never run along one line with an edge that shares neither end with them', () =>
    fc.assert(
      fc.property(laneDraft({ nodes: 12, edges: 12 }, { nodes: 5, edges: 4 }), (d) => {
        const out = layoutLanes(d);
        for (const [a, b] of pairs(d.edges)) {
          if (a.from === b.from || a.to === b.to) continue;
          for (const p of runsOf(out.edges[a.id]!)) for (const q of runsOf(out.edges[b.id]!)) expect(sharedLength(p, q), `${a.id} on ${b.id}`).toBeLessThanOrEqual(0.5);
        }
      }),
      { numRuns: 500, endOnFailure: true },
    ));

  it('never leave a card where another edge enters it', () =>
    holdsFor((d, out) => {
      const leaving = new Set(d.edges.map((e) => JSON.stringify(out.edges[e.id]![0])));
      for (const e of d.edges) expect(leaving.has(JSON.stringify(out.edges[e.id]!.at(-1))), e.id).toBe(false);
    }));

  it('never share the straight run at a card, unless they leave or enter the same one', () =>
    holdsFor((d, out) => {
      for (const [a, b] of pairs(d.edges)) {
        if (!shareNoEnd(a, b)) continue;
        for (const p of portRuns(out.edges[a.id]!)) for (const q of portRuns(out.edges[b.id]!)) expect(sharedLength(p, q), `${a.id} on ${b.id}`).toBeLessThanOrEqual(0.5);
      }
    }));
});

it('routes keep off the cards, the edges of the lanes and those of the phase headers, and off each other at a card, in a crowded diagram too', () =>
  fc.assert(
    fc.property(laneDraft({ nodes: 6, edges: 30 }, { nodes: 5, edges: 20 }), (d) => {
      const out = layoutLanes(d);
      const ruled = [...Object.values(out.lanes!).flatMap((l) => [l.y, l.y + l.height]), ...(d.phases ? [PHASE_HEADER_BOTTOM] : [])];
      for (const e of d.edges) for (const [a, b] of runsOf(out.edges[e.id]!)) expect(a.y === b.y && ruled.includes(a.y), e.id).toBe(false);
      for (const e of d.edges) for (const run of runsOf(out.edges[e.id]!)) for (const card of Object.values(out.nodes)) expect(crosses(run, card), e.id).toBe(false);
      for (const [a, b] of pairs(d.edges)) if (shareNoEnd(a, b)) for (const p of portRuns(out.edges[a.id]!)) for (const q of portRuns(out.edges[b.id]!)) expect(sharedLength(p, q), `${a.id} on ${b.id}`).toBeLessThanOrEqual(0.5);
    }),
    // Shrinking a crowd outlasts the test's timeout; the seed it reports replays it.
    { numRuns: 400, endOnFailure: true },
  ));

describe('two edges between the same cards, or of different tones, never leave or enter a card at one point while its sides have a port for each', () => {
  const portsApart = (edges: DiagramDraft['edges'], d: DiagramDraft, out: LaidOutDiagram) => {
    const tone = (e: DiagramDraft['edges'][number]) => `${e.tone} ${e.kind === 'return'}`;
    const isRoomy = (card: string) => d.edges.flatMap((e) => [e.from, e.to]).filter((end) => end === card).length <= PORTS_LEFT_AND_RIGHT;
    for (const [a, b] of pairs(edges)) {
      if (tone(a) === tone(b) && (a.from !== b.from || a.to !== b.to)) continue;
      if (a.from === b.from && isRoomy(a.from)) expect(out.edges[a.id]![0], `${a.id} and ${b.id} leave ${a.from}`).not.toEqual(out.edges[b.id]![0]);
      if (a.to === b.to && isRoomy(a.to)) expect(out.edges[a.id]!.at(-1), `${a.id} and ${b.id} enter ${a.to}`).not.toEqual(out.edges[b.id]!.at(-1));
    }
  };

  it('self-loops included', () => holdsFor((d, out) => portsApart(d.edges, d, out), { nodes: 4, edges: 14 }));

  it('in a crowded diagram too', () =>
    fc.assert(
      fc.property(laneDraft({ nodes: 6, edges: 30 }, { nodes: 5, edges: 20 }), (d) => portsApart(d.edges.filter(betweenTwoCards), d, layoutLanes(d))),
      { numRuns: 400, endOnFailure: true },
    ));
});

it('routes back over the top lane never run along the phase headers', () =>
  fc.assert(
    fc.property(laneDraft({ nodes: 6, edges: 24 }, { nodes: 3, edges: 12 }), (r) => {
      const d: DiagramDraft = {
        ...r,
        lanes: r.lanes!.slice(0, 1),
        nodes: r.nodes.map(({ group: _, ...n }) => ({ ...n, lane: 'l0' })),
        groups: undefined,
        phases: [{ id: 'p', label: 'P', nodes: ['n0'] }],
      };
      const out = layoutLanes(d);
      for (const e of d.edges) for (const [a, b] of runsOf(out.edges[e.id]!)) expect(a.y === b.y && a.y === PHASE_HEADER_BOTTOM, e.id).toBe(false);
    }),
    { numRuns: 100 },
  ));

describe('lane labels', () => {
  const coverNothing = (d: DiagramDraft, out: LaidOutDiagram) => {
    const titles = (d.groups ?? []).map((g): Rect => ({ ...out.groups[g.id]!, width: Math.min(out.groups[g.id]!.width, labelWidth(g.label) + 24), height: GROUP_LABEL }));
    const frames = (d.groups ?? []).map((g, i) => ({ rect: out.groups[g.id]!, band: GROUP_LABEL, title: titles[i]!.width }));
    fc.pre(placeLabels(d.edges, out.edges, Object.values(out.nodes), false, frames).forced === 0);
    const pills = d.edges.flatMap((e) => (e.label ? [pill(out.labels![e.id]!, e.label)] : []));
    pills.forEach((p, i) => {
      for (const r of [...Object.values(out.nodes), ...titles, ...pills.slice(i + 1)]) expect(overlaps(p, r)).toBe(false);
    });
  };

  it('lie inside the diagram, one for every labelled edge', () =>
    holdsFor((d, out) => {
      expect(Object.keys(out.labels!).sort()).toEqual(d.edges.filter((e) => e.label).map((e) => e.id).sort());
      for (const e of d.edges) if (e.label) expect(holds(box(out.bounds), pill(out.labels![e.id]!, e.label)), e.id).toBe(true);
    }));

  it('cover no card, group title or other label while any spot is free of them', () => holdsFor(coverNothing));

  it('keep off the title of the group a fan leads into, however long it is', () =>
    fc.assert(
      fc.property(fanIntoGroup(TITLE_TEXT), (fan) => {
        const d: DiagramDraft = { ...fan, kind: 'workflow', lanes: [{ id: 'above', label: 'Above' }, { id: 'below', label: 'Below' }], nodes: fan.nodes.map((n) => ({ ...n, lane: 'group' in n ? 'below' : 'above' })) };
        coverNothing(d, layoutLanes(d));
      }),
      { numRuns: 200 },
    ));

  it('fit side by side between two neighbours that call each other, up to the widest gutter', () =>
    fc.assert(
      fc.property(shortText, shortText, fc.boolean(), (there, back, reply) => {
        fc.pre(8 + labelWidth(there) + 16 + labelWidth(back) + 16 <= WIDEST_GUTTER);
        const d: DiagramDraft = {
          kind: 'workflow',
          title: 't',
          lanes: [{ id: 'l', label: 'Lane' }],
          nodes: ['a', 'b'].map((id) => ({ id, type: 'service', lane: 'l', card: { title: id } })),
          edges: [
            { id: 'there', from: 'a', to: 'b', label: there },
            { id: 'back', from: 'b', to: 'a', label: back, ...(reply ? { kind: 'return' as const } : {}) },
          ],
        };
        const out = layoutLanes(d);
        expect(placeLabels(d.edges, out.edges, Object.values(out.nodes)).unseated).toBe(0);
        expect(out.nodes.b!.x - out.nodes.a!.x - out.nodes.a!.width).toBeGreaterThan(labelWidth(there) + labelWidth(back) + 32);
      }),
    ));
});
