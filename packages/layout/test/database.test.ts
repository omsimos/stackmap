import { CARD, CARDINALITIES, cardSize, columnCentre, RELATION_SYMBOL, relationOf, TABLE, TABLE_TYPES, type DiagramDraft, type DiagramEdge, type Point } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { layoutDiagram } from '../src/index';
import { LABEL_H, labelWidth } from '../src/labels';
import { flaws, holds, overlaps, spanOf } from './routes-geometry';

const maybe = <T>(arb: fc.Arbitrary<T>) => fc.option(arb, { nil: undefined });
const column = fc.record({ type: fc.constant('uuid'), pk: fc.boolean(), fk: fc.boolean(), unique: fc.boolean(), nullable: fc.boolean() });
const tables = fc
  .record({
    compact: fc.boolean(),
    nodes: fc.array(fc.record({ type: fc.constantFrom(...TABLE_TYPES), columns: fc.array(column, { maxLength: 6 }), group: maybe(fc.nat(1)) }), { minLength: 1, maxLength: 6 }),
    edges: fc.array(
      fc.record({
        from: fc.nat(),
        to: fc.nat(),
        fromColumn: maybe(fc.nat()),
        toColumn: maybe(fc.nat()),
        cardinality: maybe(fc.constantFrom(...CARDINALITIES)),
        tone: maybe(fc.constantFrom('main' as const, 'security' as const, 'error' as const)),
        label: maybe(fc.constant('places')),
      }),
      { maxLength: 8 },
    ),
  })
  .map((r): DiagramDraft => {
    const pick = (i: number, at: number | undefined) => {
      const { columns } = r.nodes[i]!;
      return at === undefined || !columns.length ? undefined : `c${at % columns.length}`;
    };
    return {
      kind: 'database',
      title: 't',
      ...(r.compact ? { density: 'compact' as const } : {}),
      groups: [{ id: 'g0', label: 'Sales' }, { id: 'g1', label: 'Catalog' }],
      nodes: r.nodes.map((n, i) => ({ id: `n${i}`, type: n.type, ...(n.group === undefined ? {} : { group: `g${n.group}` }), card: { title: `n${i}`, columns: n.columns.map((c, j) => ({ name: `c${j}`, ...c })) } })),
      edges: r.edges.map((e, i): DiagramEdge => {
        const [from, to] = [e.from % r.nodes.length, e.to % r.nodes.length];
        return { id: `e${i}`, from: `n${from}`, to: `n${to}`, fromColumn: pick(from, e.fromColumn), toColumn: pick(to, e.toColumn), cardinality: e.cardinality, tone: e.tone, label: e.label };
      }),
    };
  });

const holdsFor = (rule: (d: DiagramDraft, out: Awaited<ReturnType<typeof layoutDiagram>>) => void) =>
  fc.assert(
    fc.property(tables, async (d) => rule(d, await layoutDiagram(d))),
    { numRuns: 120 },
  );
const ends = (d: DiagramDraft, routes: Record<string, Point[]>) =>
  d.edges.flatMap((e) =>
    (['from', 'to'] as const).map((end) => ({ e, end, node: e[end], column: end === 'from' ? e.fromColumn : e.toColumn, at: end === 'from' ? routes[e.id]![0]! : routes[e.id]!.at(-1)! })),
  );

describe('database layouts', () => {
  it('bring every relation to the row of the column it names, or to the header', () =>
    holdsFor((d, out) => {
      if (d.density) return;
      for (const { e, node, column, at } of ends(d, out.edges)) {
        const card = out.nodes[node]!;
        const row = d.nodes.find((n) => n.id === node)!.card.columns!.findIndex((c) => c.name === column);
        const middle = card.y + (row < 0 ? CARD.header / 2 : columnCentre(row));
        expect(Math.abs(at.y - middle), e.id).toBeLessThan(TABLE.column / 2);
        expect([card.x, card.x + card.width], e.id).toContain(at.x);
      }
    }));

  it('join relations at one point of a table only where their ends look alike', () =>
    holdsFor((d, out) => {
      const looks = new Map<string, string>();
      for (const { e, end, node, at } of ends(d, out.edges)) {
        const look = `${e.tone ?? ''} ${relationOf(d, e)[end]}`;
        const key = `${node}@${at.x},${at.y}`;
        expect(looks.get(key) ?? look, key).toBe(look);
        looks.set(key, look);
      }
    }));

  it('draw clean routes that leave room for the symbols at both ends, and keep the tables apart', () =>
    holdsFor((d, out) => {
      for (const e of d.edges) {
        const route = out.edges[e.id]!;
        expect(flaws(route), e.id).toEqual([]);
        for (const [a, b] of [route.slice(0, 2), route.slice(-2)] as [Point, Point][]) expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y), e.id).toBeGreaterThanOrEqual(20);
        expect(holds({ x: 0, y: 0, ...out.bounds }, spanOf(route)), e.id).toBe(true);
      }
      const rects = Object.values(out.nodes);
      rects.forEach((a, i) => rects.slice(i + 1).forEach((b) => expect(overlaps(a, b)).toBe(false)));
      for (const n of d.nodes) expect(out.nodes[n.id]).toMatchObject(cardSize(n.card, d.density ?? 'table'));
    }));

  it('keep a label off the symbols at the ends of its relation', async () => {
    const parents = ['users', 'shops', 'plans'];
    const d: DiagramDraft = {
      kind: 'database',
      title: 't',
      nodes: ['orders', ...parents].map((id) => ({ id, type: 'table', card: { title: id, columns: [{ name: 'id', pk: true }] } })),
      edges: parents.map((to) => ({ id: to, from: 'orders', to, toColumn: 'id', label: 'belongs to' })),
    };
    for (const density of [undefined, 'compact' as const]) {
      const { edges, labels } = await layoutDiagram({ ...d, density });
      for (const e of d.edges) {
        const label = labels![e.id]!;
        const pill = { x: label.x - labelWidth(e.label!) / 2, y: label.y - LABEL_H / 2, width: labelWidth(e.label!), height: LABEL_H };
        for (const [x, y, dx] of [[edges[e.id]![0]!.x, edges[e.id]![0]!.y, 0], [edges[e.id]!.at(-1)!.x, edges[e.id]!.at(-1)!.y, -RELATION_SYMBOL.length]] as const)
          expect(overlaps(pill, { x: x + dx, y: y - RELATION_SYMBOL.half, width: RELATION_SYMBOL.length, height: 2 * RELATION_SYMBOL.half }), `${density} ${e.id}`).toBe(false);
      }
    }
  });

  it('stay in one row where folding would send a relation back round the diagram', async () => {
    const chain = (group: string, ids: string[]) => ids.map((id) => ({ id, type: 'table' as const, group, card: { title: id, columns: [{ name: 'id', pk: true }, { name: 'next' }] } }));
    const d: DiagramDraft = {
      kind: 'database',
      title: 't',
      groups: [{ id: 'work', label: 'Work' }, { id: 'people', label: 'People' }],
      nodes: [...chain('work', ['comments', 'issues', 'projects']), ...chain('people', ['memberships', 'users'])],
      edges: [['comments', 'issues'], ['issues', 'projects'], ['memberships', 'users'], ['comments', 'users'], ['issues', 'users']].map(([from, to], i) => ({ id: `e${i}`, from: from!, to: to!, fromColumn: 'next', toColumn: 'id' })),
    };
    const { work, people } = (await layoutDiagram(d)).groups;
    expect(people!.x).toBeGreaterThan(work!.x + work!.width);
  });

  it('always flow left to right', async () => {
    const d: DiagramDraft = {
      kind: 'database',
      title: 't',
      nodes: ['orders', 'users'].map((id) => ({ id, type: 'table', card: { title: id, columns: [{ name: 'id', pk: true }] } })),
      edges: [{ id: 'e', from: 'orders', to: 'users', toColumn: 'id' }],
    };
    expect({ ...(await layoutDiagram({ ...d, direction: 'DOWN' })), draft: d }).toEqual(await layoutDiagram(d));
  });
});
