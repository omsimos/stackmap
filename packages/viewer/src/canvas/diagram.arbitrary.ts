import * as fc from 'fast-check';
import {
  CARDINALITIES,
  cardSize,
  cardVariant,
  DIAGRAM_KINDS,
  hasGroups,
  INFRA_TYPES,
  isLaneKind,
  SPAN,
  STATE_TYPES,
  TABLE_TYPES,
  type CardData,
  type DiagramDraft,
  type DiagramEdge,
  type DiagramKind,
  type LaidOutDiagram,
  type Point,
  type Rect,
  type TableColumn,
} from '@stackmap/core';

export const int = (min: number, max: number) => fc.integer({ min, max });
export const maybe = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });

export const stageSize = fc.record({ width: int(320, 2200), height: int(400, 1400) });
export const contentRect: fc.Arbitrary<Rect> = fc.record({ x: int(-300, 300), y: int(-300, 300), width: int(180, 5000), height: int(60, 5000) });

/** Text the schema accepts: something visible in it, any script. */
export const visibleText = (maxLength = 40) => fc.string({ unit: 'grapheme', minLength: 1, maxLength }).filter((s) => /\S/.test(s));

const footerItem = fc.record({ text: visibleText(), icon: fc.constantFrom('region' as const, 'secure' as const, 'members' as const) }, { requiredKeys: ['text'] });

const tableColumn: fc.Arbitrary<TableColumn> = fc.record(
  { name: visibleText(), type: visibleText(), pk: fc.boolean(), fk: fc.boolean(), unique: fc.boolean(), nullable: fc.boolean() },
  { requiredKeys: ['name'] },
);

export const cardData: fc.Arbitrary<CardData> = fc.record(
  {
    title: visibleText(),
    subtitle: visibleText(),
    brand: fc.constantFrom('postgresql', 'redis', 'no-such-brand', 'constructor'),
    rows: fc.array(fc.record({ label: visibleText(), value: visibleText(), mono: fc.boolean() }, { requiredKeys: ['label', 'value'] }), { maxLength: 6 }),
    stats: fc.array(fc.record({ value: visibleText(), label: visibleText() }), { maxLength: 3 }),
    statsNote: visibleText(),
    footer: fc.record({ left: footerItem, right: footerItem }, { requiredKeys: [] }),
    cta: fc.record({ label: visibleText(), href: fc.webUrl() }, { requiredKeys: ['label'] }),
    tag: visibleText(),
    columns: fc.uniqueArray(tableColumn, { maxLength: 6, selector: (c) => c.name }),
  },
  { requiredKeys: ['title'] },
);

const COLUMN = 420;
const ROW = 520;
const HEADER = 60;

const at = (r: Rect, fx: number, fy: number): Point => ({ x: r.x + r.width * fx, y: Math.round(r.y + r.height * fy) });
const distinct = (points: Point[]) => points.filter((p, i) => !i || p.x !== points[i - 1]!.x || p.y !== points[i - 1]!.y);

const edgeSpec = fc.record({
  from: fc.nat(),
  to: fc.nat(),
  kind: maybe(fc.constantFrom('sync' as const, 'async' as const, 'return' as const)),
  tone: maybe(fc.constantFrom('main' as const, 'security' as const, 'error' as const)),
  label: maybe(visibleText(24)),
  leave: fc.constantFrom(0.25, 0.5, 0.75),
  arrive: fc.constantFrom(0.25, 0.5, 0.75),
  trunk: int(1, 5),
  cardinality: maybe(fc.constantFrom(...CARDINALITIES)),
  columns: fc.tuple(fc.nat(5), fc.nat(5)),
});
const areaRect = fc.record({ x: int(-200, 1500), y: int(-200, 2000), width: int(200, 1500), height: int(100, 1200) });
const placed = fc.array(areaRect, { maxLength: 3 });

const spec = (kinds: readonly DiagramKind[]) =>
  fc.record({
    kind: fc.constantFrom(...kinds),
    density: maybe(fc.constant('compact' as const)),
    direction: maybe(fc.constantFrom('RIGHT' as const, 'DOWN' as const)),
    cells: fc.uniqueArray(fc.nat(15), { minLength: 1, maxLength: 7 }),
    types: fc.array(fc.nat(), { minLength: 7, maxLength: 7 }),
    cards: fc.array(cardData, { minLength: 7, maxLength: 7 }),
    edges: fc.array(edgeSpec, { maxLength: 9 }),
    groups: fc.array(fc.record({ parent: maybe(fc.nat()), rect: areaRect, tone: maybe(fc.constant('security' as const)) }), { maxLength: 4 }),
    childFirst: fc.boolean(),
    lanes: placed,
    phases: placed,
    views: fc.array(fc.uniqueArray(fc.nat(6), { minLength: 1, maxLength: 7 }), { maxLength: 2 }),
    bars: fc.array(fc.record({ participant: fc.nat(), top: int(0, 400), height: int(16, 200), depth: int(0, 2), opensAt: maybe(fc.nat()), nested: fc.boolean() }), { maxLength: 4 }),
  });

const pick = <T>(list: T[], i: number): T => list[i % list.length]!;
const record = <T>(prefix: string, list: T[]): Record<string, T> => Object.fromEntries(list.map((v, i) => [`${prefix}${i}`, v]));

/** A diagram the schema could accept, laid out on a grid: orthogonal routes that start and end on a card's side (or lifeline). */
export const laidOut = (kinds: readonly DiagramKind[] = DIAGRAM_KINDS): fc.Arbitrary<LaidOutDiagram> =>
  spec(kinds).map((s) => {
    const { kind } = s;
    const sequence = kind === 'sequence';
    const database = kind === 'database';
    const waterfall = kind === 'waterfall';
    const types = kind === 'lifecycle' ? STATE_TYPES : database ? TABLE_TYPES : INFRA_TYPES;
    const nodes = s.cells.map((_, i) => ({ id: `n${i}`, type: types[s.types[i]! % types.length]!, card: s.cards[i]!, ...(waterfall && { start: s.cells[i]!, duration: s.types[i]! % 20 }) }));
    const rects = nodes.map((n, i): Rect => {
      const cell = s.cells[i]!;
      const size = cardSize(n.card, cardVariant(s));
      if (waterfall) return { x: 0, y: HEADER + i * (SPAN.height + 8), width: 900, height: SPAN.height };
      return sequence ? { x: i * COLUMN, y: 0, ...size } : { x: (cell % 4) * COLUMN, y: Math.floor(cell / 4) * ROW, ...size };
    });
    const line = (i: number) => rects[i]!.x + rects[i]!.width / 2;

    const edges: DiagramEdge[] = [];
    const routes: Point[][] = [];
    s.edges.forEach((e, i) => {
      if (waterfall) {
        // Every span but the first is started by one above it.
        if (i + 1 >= nodes.length) return;
        const [from, to] = [e.from % (i + 1), i + 1];
        edges.push({ id: `e${i}`, from: `n${from}`, to: `n${to}`, kind: e.kind === 'async' ? e.kind : undefined, tone: e.tone });
        const y = rects[to]!.y + SPAN.height / 2;
        routes.push([{ x: 21, y: rects[from]!.y + SPAN.height }, { x: 21, y }, { x: 38, y }]);
        return;
      }
      const [from, to] = [e.from % nodes.length, e.to % nodes.length];
      const column = (node: number, at: number) => nodes[node]!.card.columns?.[at]?.name;
      const relation = database && { fromColumn: column(from, e.columns[0]), toColumn: column(to, e.columns[1]), cardinality: e.cardinality };
      edges.push({ id: `e${i}`, from: `n${from}`, to: `n${to}`, kind: database ? undefined : e.kind, tone: e.tone, label: e.label, ...relation });
      if (sequence) {
        const y = 2 * HEADER + 80 + i * 48;
        const [a, b] = [line(from), line(to)];
        routes.push(from === to ? [{ x: a, y }, { x: a + 40, y }, { x: a + 40, y: y + 24 }, { x: a, y: y + 24 }] : [{ x: a, y }, { x: b, y }]);
        return;
      }
      const a = at(rects[from]!, 1, e.leave);
      const b = at(rects[to]!, 0, e.arrive);
      const x = a.x + e.trunk * 20;
      routes.push(a.y === b.y ? [a, b] : distinct([a, { x, y: a.y }, { x, y: b.y }, b]));
    });

    const groups = s.groups.map((g, i) => ({ id: `g${i}`, label: `Group ${i}`, tone: g.tone, parent: i && g.parent !== undefined ? `g${g.parent % i}` : undefined }));
    const draft: DiagramDraft = {
      kind,
      density: s.density,
      title: 'Generated',
      direction: s.direction,
      groups: !hasGroups(kind) ? undefined : s.childFirst ? groups.reverse() : groups,
      lanes: isLaneKind(kind) ? s.lanes.map((_, i) => ({ id: `l${i}`, label: `Lane ${i}`, tone: i % 2 ? ('exception' as const) : undefined })) : undefined,
      phases: waterfall ? undefined : s.phases.map((_, i) => ({ id: `p${i}`, label: `Phase ${i}` })),
      nodes,
      edges,
      views: s.views.map((v, i) => ({ id: `v${i}`, label: `View ${i}`, nodes: [...new Set(v.map((n) => `n${n % nodes.length}`))] })),
    };
    return {
      draft,
      nodes: record('n', rects),
      groups: record('g', s.groups.map((g) => g.rect)),
      edges: record('e', routes),
      bounds: { width: 4 * COLUMN, height: 4 * ROW },
      lanes: isLaneKind(kind) ? record('l', s.lanes) : undefined,
      phases: waterfall ? undefined : record('p', s.phases),
      waterfall: waterfall
        ? {
            axis: { top: HEADER, bottom: HEADER + nodes.length * (SPAN.height + 8), ticks: [0, 20, 40].map((t) => ({ x: 300 + t * 10, label: `${t} ms` })) },
            spans: record('n', rects.map((r, i) => {
              const bar = { x: 300 + nodes[i]!.start! * 10, y: r.y + 11, width: 3 + nodes[i]!.duration! * 10, height: 18 };
              return { depth: 0, bar, label: bar.x + bar.width + SPAN.label.gap };
            })),
          }
        : undefined,
      sequence: sequence
        ? {
            lifelines: record('n', rects.map((r, i) => ({ x: line(i), top: r.height, bottom: 900 }))),
            activations: s.bars.flatMap((b) => {
              const message = b.opensAt === undefined || !edges.length ? null : b.opensAt % edges.length;
              const participant = message === null ? b.participant % nodes.length : s.edges[message]!.to % nodes.length;
              const top = message === null ? 100 + b.top : routes[message]!.at(-1)!.y - 6;
              const bar = (depth: number, y: number) => ({ participant: `n${participant}`, depth, rect: { x: line(participant) - 5 + depth * 5, y, width: 10, height: b.height } });
              return b.nested ? [bar(b.depth, top), bar(b.depth + 1, top + 4)] : [bar(b.depth, top)];
            }),
          }
        : undefined,
    };
  });

/** An orthogonal polyline with at least two distinct points, as a layout routes edges. */
export const orthogonalRoute: fc.Arbitrary<Point[]> = fc
  .tuple(fc.record({ x: int(-500, 500), y: int(-500, 500) }), fc.boolean(), fc.array(int(-400, 400).filter((d) => d !== 0), { minLength: 1, maxLength: 6 }))
  .map(([start, across, legs]) => {
    const points = [start];
    legs.forEach((d, i) => {
      const p = points.at(-1)!;
      points.push(across === (i % 2 === 0) ? { x: p.x + d, y: p.y } : { x: p.x, y: p.y + d });
    });
    return points;
  });
