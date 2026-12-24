import { cardSize, measureText, usesCompactCards, type DiagramDraft, type DiagramGroup, type LaidOutDiagram, type Point, type Rect } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { GROUP_LABEL_BAND, layoutDiagram, STAGE_LABEL_BAND } from '../src/index';
import { placeLabels } from '../src/labels';
import { elkDraft, GROUP_LABELS } from './elk-arbitrary';
import { edge, fanIntoGroup, KINDS, TITLE_TEXT, TONES } from './lanes-arbitrary';
import { box, crosses, flaws, holds, inflated, overlaps, pill, portRuns, runLength, runsOf, sharedLength, spanOf } from './routes-geometry';

const SMALL = { nodes: 7, edges: 9 };
const laidOut = new Map<string, Promise<LaidOutDiagram>>();
/** ELK is what these rules cost. With one seed they all draw the same drafts, so each draft is laid out once. */
const layoutOnce = (d: DiagramDraft) => {
  const key = JSON.stringify(d);
  const out = laidOut.get(key) ?? layoutDiagram(d);
  laidOut.set(key, out);
  return out;
};
const holdsFor = (rule: (d: DiagramDraft, out: LaidOutDiagram) => void, { numRuns = 120, only = (_: DiagramDraft): boolean => true } = {}) =>
  fc.assert(
    fc.property(elkDraft(SMALL), async (d) => {
      fc.pre(only(d));
      rule(d, await layoutOnce(d));
    }),
    { numRuns },
  );
const pairs = <T>(list: T[]) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b] as const));
const flowSpan = (d: DiagramDraft, r: Rect) => (d.direction === 'DOWN' ? ([r.y, r.y + r.height] as const) : ([r.x, r.x + r.width] as const));
const belowTitle = (frame: Rect): Rect => ({ ...frame, y: frame.y + GROUP_LABEL_BAND, height: frame.height - GROUP_LABEL_BAND });
/** The viewer's group title: 20px in, 12.5px medium, a shield before it on a trust boundary. */
const titleRoom = (g: DiagramGroup) => 20 + (g.tone === 'security' ? 19 : 0) + measureText(g.label, 'sans500', 12.5);
/** What it takes to stay on one line: 12px either side round compact cards, 20px round full ones. */
const titleLine = (d: DiagramDraft, g: DiagramGroup) => {
  const [side, size] = usesCompactCards(d) ? [12, 12] : [20, 12.5];
  return side + (g.tone === 'security' ? 19 : 0) + measureText(g.label, 'sans500', size) + side;
};
const enclosing = (d: DiagramDraft, group: string | undefined): string[] => (group === undefined ? [] : [group, ...enclosing(d, d.groups!.find((g) => g.id === group)!.parent)]);

/** Two compact cards of different heights in a group, with edges of many styles: their ports are close and out of line. */
const busyPair = fc
  .array(fc.record({ from: fc.nat(1), to: fc.nat(1), kind: fc.constantFrom(...KINDS), tone: fc.constantFrom(...TONES) }), { minLength: 4, maxLength: 7 })
  .map((edges): DiagramDraft => ({
    kind: 'architecture',
    title: 't',
    density: 'compact',
    nodes: [{ id: 'n0', type: 'service', group: 'g', card: { title: 'N0', tag: 'tag' } }, { id: 'n1', type: 'service', group: 'g', card: { title: 'N1' } }],
    groups: [{ id: 'g', label: 'Group' }],
    edges: edges.map((e, i) => edge(i, e, 2)),
  }));
const noNeedlessStep = (d: DiagramDraft, out: LaidOutDiagram) => {
  const routes = Object.entries(out.edges);
  const endpoints = routes.flatMap(([id, r]) => [r[0]!, r.at(-1)!].map((p) => ({ id, p })));
  for (const e of d.edges) {
    const route = out.edges[e.id]!;
    if (e.from === e.to || route.length !== 4) continue;
    const [a, b, c, z] = route as [Point, Point, Point, Point];
    const [along, across] = a.y === b.y ? (['x', 'y'] as const) : (['y', 'x'] as const);
    if (Math.sign(b[along] - a[along]) !== Math.sign(z[along] - c[along]) || Math.abs(b[across] - c[across]) >= 16) continue;
    for (const [end, card, line] of [[a, out.nodes[e.from]!, [{ ...a, [across]: z[across] }, z]], [z, out.nodes[e.to]!, [a, { ...z, [across]: a[across] }]]] as const) {
      const moved = end === a ? line[0]! : line[1]!;
      const run = [line[0]!, line[1]!] as const;
      const inset = moved[across] - card[across];
      const roomy =
        inset >= 16 &&
        inset <= (across === 'y' ? card.height : card.width) - 16 &&
        !endpoints.some((o) => o.id !== e.id && (Math.hypot(o.p.x - end.x, o.p.y - end.y) < 1 || Math.hypot(o.p.x - moved.x, o.p.y - moved.y) < 12)) &&
        !Object.entries(out.nodes).some(([id, r]) => id !== e.from && id !== e.to && crosses(run, r)) &&
        !routes.some(([id, r]) => id !== e.id && runsOf(r).some((other) => sharedLength(run, other) > 0));
      expect(roomy, `${e.id} could be straight`).toBe(false);
    }
  }
};

describe('architecture and dataflow layouts', () => {
  it('hold every card at its size, every frame, stage and route inside the bounds', () =>
    holdsFor((d, out) => {
      for (const n of d.nodes) expect(out.nodes[n.id]).toMatchObject(cardSize(n.card, usesCompactCards(d) ? 'compact' : 'full'));
      for (const r of [...Object.values(out.nodes), ...Object.values(out.groups), ...Object.values(out.phases ?? {}), ...Object.values(out.edges).map(spanOf)]) expect(holds(box(out.bounds), r)).toBe(true);
    }));

  it('keep cards and frames apart, and what a frame holds inside it, below its title', () =>
    holdsFor((d, out) => {
      const members = [...d.nodes.map((n) => ({ rect: out.nodes[n.id]!, within: enclosing(d, n.group) })), ...(d.groups ?? []).map((g) => ({ id: g.id, rect: out.groups[g.id]!, within: enclosing(d, g.parent) }))];
      for (const m of members) for (const g of m.within) expect(holds(belowTitle(out.groups[g]!), m.rect), `in ${g}`).toBe(true);
      for (const [a, b] of pairs(Object.values(out.nodes))) expect(overlaps(a, b)).toBe(false);
      for (const g of d.groups ?? []) for (const m of members) if (!m.within.includes(g.id) && !enclosing(d, g.id).includes((m as { id?: string }).id ?? '')) expect(overlaps(m.rect, out.groups[g.id]!), `beside ${g.id}`).toBe(false);
    }));

  it('give every group a frame that holds its title on one line', () =>
    holdsFor((d, out) => {
      for (const g of d.groups ?? []) expect(out.groups[g.id]!.width, g.id).toBeGreaterThanOrEqual(titleLine(d, g));
    }));

  it('draw clean routes: no slant, no repeated point, no bend that does not turn', () =>
    holdsFor((d, out) => {
      for (const e of d.edges) expect(flaws(out.edges[e.id]!), e.id).toEqual([]);
    }));

  it('take edges of one style out of (or into) a side of a card at one point, and those of another style apart', () =>
    holdsFor((d, out) => {
      const ends = d.edges.flatMap((e) => (e.from === e.to ? [] : [{ node: e.from, role: 'out', e, p: out.edges[e.id]![0]! }, { node: e.to, role: 'in', e, p: out.edges[e.id]!.at(-1)! }]));
      const sideOf = (r: Rect, p: Point) => (d.direction === 'DOWN' ? p.y === r.y : p.x === r.x);
      for (const [a, b] of pairs(ends)) {
        if (a.node !== b.node || sideOf(out.nodes[a.node]!, a.p) !== sideOf(out.nodes[b.node]!, b.p)) continue;
        const alike = a.role === b.role && a.e.tone === b.e.tone && (a.e.kind ?? 'sync') === (b.e.kind ?? 'sync');
        const apart = Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y);
        if (alike) expect(apart, `${a.e.id} with ${b.e.id}`).toBe(0);
        else expect(apart, `${a.e.id} from ${b.e.id}`).toBeGreaterThan(4);
      }
    }));

  it('run straight for 24px into and out of a card, in a group as outside one', () =>
    holdsFor(
      (d, out) => {
        for (const e of d.edges) for (const run of portRuns(out.edges[e.id]!)) expect(runLength(run), e.id).toBeGreaterThanOrEqual(24);
      },
      { only: (d) => d.edges.every((e) => e.from !== e.to) },
    ));

  it('draw a step too shallow to read as a turn only where a straight line has no room', () => holdsFor(noNeedlessStep));

  it('straighten every step they can between two cards, whichever they straighten first', () =>
    fc.assert(
      fc.property(busyPair, async (d) => noNeedlessStep(d, await layoutDiagram(d))),
      { numRuns: 250 },
    ));

  it('line up the tops of cards in one row, top-down, those with self-loops included', () =>
    holdsFor(
      (d, out) => {
        for (const [m, n] of pairs(d.nodes)) {
          const [a, b] = [out.nodes[m.id]!, out.nodes[n.id]!];
          if (m.group === n.group && a.y < b.y + b.height && b.y < a.y + a.height) expect(a.y, `${m.id} beside ${n.id}`).toBe(b.y);
        }
      },
      { only: (d) => d.direction === 'DOWN' },
    ));
});

it('the cards one card calls, top-down, have their tops on one line, whatever their height, their self-loops and the groups beside them', () =>
  fc.assert(
    fc.property(fc.array(fc.record({ rows: fc.nat(5), loops: fc.nat(3), grouped: fc.boolean() }), { minLength: 2, maxLength: 5 }), async (called) => {
      const nodes = called.map((c, i) => ({ id: `n${i}`, type: 'service' as const, ...(c.grouped ? { group: `g${i}` } : {}), card: { title: `N${i}`, rows: Array.from({ length: c.rows }, (_, j) => ({ label: `k${j}`, value: 'v' })) } }));
      const d: DiagramDraft = {
        kind: 'architecture',
        title: 't',
        direction: 'DOWN',
        nodes: [{ id: 'hub', type: 'client', card: { title: 'Hub' } }, ...nodes],
        edges: called.flatMap((c, i) => [{ id: `to-n${i}`, from: 'hub', to: `n${i}` }, ...Array.from({ length: c.loops }, (_, j) => ({ id: `loop-n${i}-${j}`, from: `n${i}`, to: `n${i}` }))]),
        groups: called.flatMap((c, i) => (c.grouped ? [{ id: `g${i}`, label: 'Group' }] : [])),
      };
      const out = await layoutDiagram(d);
      expect(new Set(nodes.filter((n) => !n.group).map((n) => out.nodes[n.id]!.y)).size).toBeLessThanOrEqual(1);
    }),
    { numRuns: 100 },
  ));

describe('edge labels in architecture and dataflow layouts', () => {
  /** Labels keep this far past the end of a title, so a spot within it is not a free one. */
  const TITLE_CLEARANCE = 8;
  const frames = (d: DiagramDraft, out: LaidOutDiagram) => (d.groups ?? []).map((g) => ({ rect: out.groups[g.id]!, band: GROUP_LABEL_BAND, title: Math.ceil(titleRoom(g)) + TITLE_CLEARANCE }));

  it('are placed inside the diagram for every labelled edge', () =>
    holdsFor((d, out) => {
      for (const e of d.edges) if (e.label) expect(holds(box(out.bounds), pill(out.labels![e.id]!, e.label)), e.id).toBe(true);
    }));

  const coverNothing = (d: DiagramDraft, out: LaidOutDiagram) => {
    const cards = Object.values(out.nodes);
    fc.pre(placeLabels(d.edges, out.edges, cards, !usesCompactCards(d), frames(d, out)).forced === 0);
    const titles = (d.groups ?? []).map((g): Rect => ({ ...out.groups[g.id]!, width: Math.min(out.groups[g.id]!.width, titleRoom(g)), height: GROUP_LABEL_BAND }));
    const pills = d.edges.flatMap((e) => (e.label ? [pill(out.labels![e.id]!, e.label)] : []));
    pills.forEach((p, i) => {
      for (const r of [...cards, ...titles, ...pills.slice(i + 1)]) expect(overlaps(p, r)).toBe(false);
    });
  };

  it('cover no card, group title or other label while any spot is free of them', () => holdsFor(coverNothing));

  it('keep off the title of the group a fan leads into, however long it is', () =>
    fc.assert(
      fc.property(fanIntoGroup(TITLE_TEXT), fc.boolean(), async (fan, compact) => {
        const d: DiagramDraft = { ...fan, kind: 'architecture', direction: 'DOWN', ...(compact ? { density: 'compact' } : {}) };
        coverNothing(d, await layoutDiagram(d));
      }),
      { numRuns: 40 },
    ));
});

describe('stages', () => {
  it('follow each other in draft order, each round its own cards, all clear of the stage labels', () =>
    holdsFor(
      (d, out) => {
        const bands = d.phases!.map((p) => out.phases![p.id]!);
        bands.slice(1).forEach((b, i) => expect(flowSpan(d, b)[0]).toBeGreaterThanOrEqual(flowSpan(d, bands[i]!)[1]));
        for (const [i, p] of d.phases!.entries()) {
          const inner = d.direction === 'DOWN' ? { ...bands[i]!, x: bands[i]!.x + 160, width: bands[i]!.width - 160 } : { ...bands[i]!, y: bands[i]!.y + STAGE_LABEL_BAND, height: bands[i]!.height - STAGE_LABEL_BAND };
          for (const id of p.nodes!) expect(holds(inner, inflated(out.nodes[id]!, 20)), `${id} in ${p.id}`).toBe(true);
          for (const r of [...Object.values(out.nodes), ...Object.values(out.groups)]) expect(d.direction === 'DOWN' ? r.x : r.y).toBeGreaterThanOrEqual(d.direction === 'DOWN' ? inner.x : inner.y);
        }
      },
      { numRuns: 60, only: (d) => !!d.phases },
    ));
});

const compactNodes = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `n${i}`, type: 'service' as const, card: { title: `N${i}` } }));

it('a stage that holds every card of a group holds its frame', () =>
  fc.assert(
    fc.property(elkDraft(SMALL).filter((d) => d.nodes.some((n) => n.group)), async (d) => {
      const group = d.nodes.find((n) => n.group)!.group!;
      const nodes = d.nodes.filter((n) => enclosing(d, n.group).includes(group)).map((n) => n.id);
      const out = await layoutDiagram({ ...d, phases: [{ id: 'p', label: 'P', nodes }] });
      expect(holds(out.phases!.p!, out.groups[group]!)).toBe(true);
    }),
    { numRuns: 30 },
  ));

it('a group keeps the cards of a chain in it a label apart, and its routes off their sides', () =>
  fc.assert(
    fc.property(fc.integer({ min: 2, max: 4 }), fc.constantFrom('RIGHT' as const, 'DOWN' as const), fc.boolean(), async (count, direction, skip) => {
      const nodes = compactNodes(count).map((n) => ({ ...n, group: 'g' }));
      const edges = [...nodes.slice(1).map((n, i) => ({ id: `e${i}`, from: `n${i}`, to: n.id })), ...(skip && count > 2 ? [{ id: 'skip', from: 'n0', to: `n${count - 1}` }] : [])];
      const d: DiagramDraft = { kind: 'architecture', title: 't', density: 'compact', direction, nodes, edges, groups: [{ id: 'g', label: 'Group' }] };
      const out = await layoutDiagram(d);
      nodes.slice(1).forEach((n, i) => expect(flowSpan(d, out.nodes[n.id]!)[0] - flowSpan(d, out.nodes[`n${i}`]!)[1]).toBeGreaterThanOrEqual(80));
      const beside = (r: Rect): Rect => (direction === 'DOWN' ? { ...r, x: r.x - 19, width: r.width + 38 } : { ...r, y: r.y - 19, height: r.height + 38 });
      for (const run of runsOf(out.edges.skip ?? [])) for (const n of nodes.slice(1, -1)) expect(crosses(run, beside(out.nodes[n.id]!))).toBe(false);
    }),
    { numRuns: 60 },
  ));

it('calls run with the flow and replies against it', () =>
  fc.assert(
    fc.property(
      fc.integer({ min: 2, max: 4 }),
      fc.constantFrom('RIGHT' as const, 'DOWN' as const),
      fc.array(fc.record({ a: fc.nat(3), b: fc.nat(3), reply: fc.boolean(), label: fc.option(fc.constantFrom('ok', 'stream + metadata'), { nil: undefined }) }), { minLength: 1, maxLength: 6 }),
      async (count, direction, links) => {
        const edges = links.flatMap(({ a, b, reply, label }, i) => {
          const [first, last] = [Math.min(a, b) % count, Math.max(a, b) % count].sort((x, y) => x - y) as [number, number];
          return first === last ? [] : [{ id: `e${i}`, from: `n${reply ? last : first}`, to: `n${reply ? first : last}`, ...(reply ? { kind: 'return' as const } : {}), ...(label ? { label } : {}) }];
        });
        const d: DiagramDraft = { kind: 'architecture', title: 't', density: 'compact', direction, nodes: compactNodes(count), edges };
        const out = await layoutDiagram(d);
        for (const e of edges) {
          const [caller, called] = e.kind === 'return' ? [e.to, e.from] : [e.from, e.to];
          expect(flowSpan(d, out.nodes[caller]!)[1], e.id).toBeLessThan(flowSpan(d, out.nodes[called]!)[0]);
        }
      },
    ),
    { numRuns: 50 },
  ));

it('the cards one card calls are stacked in draft order', () =>
  fc.assert(
    fc.property(fc.array(fc.nat(4), { minLength: 2, maxLength: 7 }), fc.constantFrom('RIGHT' as const, 'DOWN' as const), async (rows, direction) => {
      const called = rows.map((n, i) => ({ id: `n${i}`, type: 'service' as const, card: { title: `N${i}`, rows: Array.from({ length: n }, (_, j) => ({ label: `k${j}`, value: 'v' })) } }));
      const d: DiagramDraft = { kind: 'architecture', title: 't', direction, nodes: [{ id: 'hub', type: 'client', card: { title: 'Hub' } }, ...called], edges: called.map((n) => ({ id: `to-${n.id}`, from: 'hub', to: n.id })) };
      const out = await layoutDiagram(d);
      const across = called.map((n) => (direction === 'DOWN' ? out.nodes[n.id]!.x : out.nodes[n.id]!.y));
      expect(across).toEqual([...across].sort((a, b) => a - b));
    }),
    { numRuns: 40 },
  ));

it('a group without cards still has a frame its title fits', () =>
  fc.assert(
    fc.property(fc.array(fc.record({ label: fc.oneof(fc.constantFrom(...GROUP_LABELS), fc.string({ minLength: 1, maxLength: 40 })), secure: fc.boolean() }), { minLength: 1, maxLength: 3 }), async (given) => {
      const groups = given.map((g, i) => ({ id: `g${i}`, label: g.label, ...(g.secure ? { tone: 'security' as const } : {}) }));
      const out = await layoutDiagram({ kind: 'architecture', title: 't', nodes: compactNodes(1), edges: [], groups });
      for (const g of groups) {
        expect(out.groups[g.id]!.width).toBeGreaterThanOrEqual(titleRoom(g));
        expect(out.groups[g.id]!.height).toBeGreaterThanOrEqual(GROUP_LABEL_BAND);
      }
    }),
    { numRuns: 40 },
  ));

const CANVAS = { width: 1060, height: 1060 / 1.4 };
const zoomToFit = (size: { width: number; height: number }) => Math.min(CANVAS.width / size.width, CANVAS.height / size.height);
/** A chain of cards in one line, padding included. */
const unfolded = (direction: 'RIGHT' | 'DOWN', cards: { width: number; height: number }[]) => {
  const [length, breadth, gap] = direction === 'RIGHT' ? (['width', 'height', 120] as const) : (['height', 'width', 72] as const);
  const long = cards.reduce((sum, c) => sum + c[length], 0) + (cards.length - 1) * gap + 80;
  const broad = Math.max(...cards.map((c) => c[breadth])) + 80;
  return direction === 'RIGHT' ? { width: long, height: broad } : { width: broad, height: long };
};
const chain = (rows: number[], direction: 'RIGHT' | 'DOWN'): DiagramDraft => {
  const nodes = rows.map((n, i) => ({ id: `n${i}`, type: 'service' as const, card: { title: `N${i}`, rows: Array.from({ length: n }, (_, j) => ({ label: `k${j}`, value: 'v' })) } }));
  return { kind: 'architecture', title: 't', direction, nodes, edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, from: `n${i}`, to: n.id })) };
};

describe('a chain of cards', () => {
  it('stays in one line, unless folding it makes it read clearly larger', () =>
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 2, maxLength: 12 }), fc.constantFrom('RIGHT' as const, 'DOWN' as const), async (rows, direction) => {
        const d = chain(rows, direction);
        const line = unfolded(direction, d.nodes.map((n) => cardSize(n.card, 'full')));
        const { bounds } = await layoutDiagram(d);
        const inLine = Math.abs(bounds.width - line.width) < 1 && Math.abs(bounds.height - line.height) < 1;
        if (!inLine) expect(zoomToFit(bounds)).toBeGreaterThan(1.15 * zoomToFit(line));
      }),
      { numRuns: 40 },
    ));

  it('is folded once it is too long to read, whichever way it flows', () =>
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 9, maxLength: 14 }), fc.constantFrom('RIGHT' as const, 'DOWN' as const), async (rows, direction) => {
        const d = chain(rows, direction);
        const { bounds } = await layoutDiagram(d);
        expect(zoomToFit(bounds)).toBeGreaterThan(1.15 * zoomToFit(unfolded(direction, d.nodes.map((n) => cardSize(n.card, 'full')))));
      }),
      { numRuns: 30 },
    ));
});

it('layers of cards are folded only where they then read clearly larger than in one piece', () =>
  fc.assert(
    fc.property(fc.array(fc.oneof(fc.constant(1), fc.integer({ min: 2, max: 9 })), { minLength: 5, maxLength: 7 }), fc.nat(), async (sizes, pick) => {
      const layers = sizes.map((size, l) => Array.from({ length: size }, (_, i) => `l${l}-${i}`));
      const ids = layers.flat();
      const edges = layers.slice(1).flatMap((layer, l) => layer.map((to, i) => ({ id: `to-${to}`, from: layers[l]![(pick + i) % layers[l]!.length]!, to })));
      const d: DiagramDraft = { kind: 'architecture', title: 't', nodes: ids.map((id) => ({ id, type: 'service', card: { title: id } })), edges };
      // Stages are never folded, so the same cards in stages show the diagram in one piece, under a label strip.
      const staged = (await layoutDiagram({ ...d, phases: layers.map((nodes, i) => ({ id: `p${i}`, label: `P${i}`, nodes })) })).bounds;
      const { bounds } = await layoutDiagram(d);
      if (bounds.width < staged.width - 1) expect(zoomToFit(bounds)).toBeGreaterThan(1.1 * zoomToFit({ width: staged.width, height: staged.height - STAGE_LABEL_BAND }));
    }),
    { numRuns: 60 },
  ));

it('a large diagram that is short along the flow stays in one piece', () =>
  fc.assert(
    fc.property(fc.integer({ min: 2, max: 4 }), fc.integer({ min: 61, max: 80 }), fc.constantFrom('RIGHT' as const, 'DOWN' as const), async (count, perStep, direction) => {
      const nodes = compactNodes(count);
      const edges = nodes.slice(1).flatMap((n, i) => Array.from({ length: Math.ceil(181 / (count - 1)) + perStep - 61 }, (_, k) => ({ id: `e${i}-${k}`, from: `n${i}`, to: n.id })));
      const d: DiagramDraft = { kind: 'architecture', title: 't', density: 'compact', direction, nodes, edges };
      const out = await layoutDiagram(d);
      nodes.slice(1).forEach((n, i) => expect(flowSpan(d, out.nodes[n.id]!)[0], n.id).toBeGreaterThan(flowSpan(d, out.nodes[`n${i}`]!)[1]));
    }),
    { numRuns: 3 },
  ));
