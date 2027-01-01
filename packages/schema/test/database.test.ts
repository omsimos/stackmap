import { describe, expect, it } from 'vitest';
import type { CardData, DiagramDraft, DiagramEdge } from '@stackmap/core';
import { LIMITS, validateDiagram } from '../src/index';

const users: CardData = { title: 'users', columns: [{ name: 'id', type: 'uuid', pk: true }, { name: 'email', type: 'text', unique: true }] };
const orders: CardData = { title: 'orders', columns: [{ name: 'id', type: 'uuid', pk: true }, { name: 'user_id', type: 'uuid', fk: true }] };
const draft = (edge: Partial<DiagramEdge> = {}, over: Partial<DiagramDraft> = {}): DiagramDraft => ({
  kind: 'database',
  title: 'Shop',
  nodes: [{ id: 'orders', type: 'table', card: orders }, { id: 'users', type: 'table', card: users }],
  edges: [{ id: 'orders-users', from: 'orders', to: 'users', fromColumn: 'user_id', toColumn: 'id', ...edge }],
  ...over,
});
const found = (d: DiagramDraft) => validateDiagram(d).diagnostics.map(({ code, subject, allowedFixes }) => ({ code, subject, allowedFixes }));
const codes = (d: DiagramDraft) => found(d).map(({ code, subject }) => `${code}@${subject}`);

describe('database rules', () => {
  it('accepts tables joined by their columns, a table that references itself and two joins between two tables', () => {
    expect(found(draft())).toEqual([]);
    const tree = { ...draft().edges[0]!, id: 'parent', to: 'orders' };
    const second = { id: 'billed-to', from: 'orders', to: 'users', fromColumn: 'id', toColumn: 'email' };
    expect(found(draft({}, { edges: [draft().edges[0]!, tree, second] }))).toEqual([]);
  });

  it('warns about one join drawn twice', () => {
    expect(codes(draft({}, { edges: [draft().edges[0]!, { ...draft().edges[0]!, id: 'again' }] }))).toEqual(['semantics/parallel-edge@/edges/1']);
  });

  it('names the closest column for one the table does not have, or offers to add it', () => {
    expect(found(draft({ fromColumn: 'users_id' }))).toEqual([
      { code: 'refs/unknown-column', subject: '/edges/0/fromColumn', allowedFixes: ['use "user_id"', 'add column "users_id" to "orders"', 'remove "fromColumn"'] },
    ]);
    const full = { title: 'users', columns: Array.from({ length: LIMITS.columns }, (_, i) => ({ name: `c${i}` })) };
    const d = draft({ toColumn: 'nowhere' });
    expect(found({ ...d, nodes: [d.nodes[0]!, { ...d.nodes[1]!, card: full }] })[0]!.allowedFixes).toEqual(['remove "toColumn"']);
  });

  it('takes any column name of a table that lists none', () => {
    const d = draft();
    expect(found({ ...d, density: 'compact', nodes: d.nodes.map((n) => ({ ...n, card: { title: n.id } })) })).toEqual([]);
  });

  it('lets an overview keep the columns its relations follow from', () => {
    expect(found(draft({}, { density: 'compact' }))).toEqual([]);
    expect(codes(draft({}, { density: 'compact', kind: 'architecture', nodes: draft().nodes.map((n) => ({ ...n, type: 'database' as const })) }))).toContain('semantics/card-section-for-kind@/nodes/0/card/columns');
  });

  it('suggests only a table that has the named column', () => {
    expect(found(draft({ from: 'order' }))[0]!.allowedFixes[0]).toBe('use "orders"');
    expect(found(draft({ from: 'order', fromColumn: 'sku' }))[0]!.allowedFixes[0]).toMatch(/^add node "order"/);
  });

  it('keeps to its own types, sections and edges', () => {
    const d = draft({ kind: 'async' }, { direction: 'DOWN', phases: [{ id: 'p', label: 'P', nodes: ['users'] }] });
    const nodes = [{ ...d.nodes[0]!, type: 'database' as const }, { ...d.nodes[1]!, card: { ...users, rows: [{ label: 'rows', value: '2M' }] } }];
    expect(codes({ ...d, nodes })).toEqual([
      'semantics/type-for-kind@/nodes/0/type',
      'semantics/card-section-for-kind@/nodes/1/card/rows',
      'semantics/direction-ignored@/direction',
      'semantics/edge-kind-for-kind@/edges/0/kind',
      'semantics/phases-for-kind@/phases',
    ]);
  });

  it('keeps columns and relations out of the other kinds', () => {
    const d = draft({ cardinality: 'many-to-one' }, { kind: 'architecture' });
    expect(codes({ ...d, nodes: d.nodes.map((n) => ({ ...n, type: 'database' })) })).toEqual([
      'semantics/card-section-for-kind@/nodes/0/card/columns',
      'semantics/card-section-for-kind@/nodes/1/card/columns',
      'semantics/relation-for-kind@/edges/0/fromColumn',
      'semantics/relation-for-kind@/edges/0/toColumn',
      'semantics/relation-for-kind@/edges/0/cardinality',
    ]);
  });

  it('rejects a column listed twice', () => {
    const d = draft();
    const twice = { ...orders, columns: [...orders.columns!, { name: 'user_id' }] };
    expect(codes({ ...d, nodes: [{ ...d.nodes[0]!, card: twice }, d.nodes[1]!] })).toEqual(['semantics/duplicate-column@/nodes/0/card/columns/2/name']);
  });
});
