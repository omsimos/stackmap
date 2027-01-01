import { describe, expect, it } from 'vitest';
import { cardSize, columnCentre, relationOf, TABLE, type DiagramEdge, type TableColumn } from '../src/index';

const relation = (from: Omit<TableColumn, 'name'>, to: Omit<TableColumn, 'name'> = { pk: true }, edge: Partial<DiagramEdge> = {}, rest: TableColumn[] = []) => {
  const e: DiagramEdge = { id: 'e', from: 'a', to: 'b', fromColumn: 'x', toColumn: 'y', ...edge };
  const table = (id: string, column: TableColumn) => ({ id, type: 'table' as const, card: { title: id, columns: [column, ...rest] } });
  return relationOf({ kind: 'database', title: 't', nodes: [table('a', { name: 'x', ...from }), table('b', { name: 'y', ...to })], edges: [e] }, e);
};

describe('relationOf', () => {
  it('reads a foreign key as many to one', () => expect(relation({ fk: true })).toEqual({ cardinality: 'many-to-one', from: 'zero-or-many', to: 'one' }));
  it('reads a unique one as one to one', () => expect(relation({ fk: true, unique: true })).toEqual({ cardinality: 'one-to-one', from: 'zero-or-one', to: 'one' }));
  it('reads one that is the whole primary key as one to one, and part of one as many', () => {
    expect(relation({ fk: true, pk: true }).cardinality).toBe('one-to-one');
    expect(relation({ fk: true, pk: true }, { pk: true }, {}, [{ name: 'z', pk: true }]).cardinality).toBe('many-to-one');
  });
  it('leaves the referenced row optional where the key is nullable', () => expect(relation({ fk: true, nullable: true }).to).toBe('zero-or-one'));
  it('turns round when the target holds the key', () => expect(relation({ pk: true }, { fk: true, nullable: true })).toEqual({ cardinality: 'one-to-many', from: 'zero-or-one', to: 'zero-or-many' }));
  it('takes what the author says over what the columns do', () => {
    expect(relation({ fk: true }, { pk: true }, { cardinality: 'one-to-one' })).toEqual({ cardinality: 'one-to-one', from: 'zero-or-one', to: 'one' });
    expect(relation({}, {}, { cardinality: 'many-to-many' })).toEqual({ cardinality: 'many-to-many', from: 'zero-or-many', to: 'zero-or-many' });
  });
  it('is many to one when no column says otherwise', () => expect(relation({}, {}, { fromColumn: undefined, toColumn: undefined }).cardinality).toBe('many-to-one'));
});

it('a column is centred inside its table card, in order', () => {
  const columns = Array.from({ length: 5 }, (_, i) => ({ name: `c${i}` }));
  const { height } = cardSize({ title: 't', columns }, 'table');
  const centres = columns.map((_, i) => columnCentre(i));
  expect(centres.slice(1).map((c, i) => c - centres[i]!)).toEqual(Array(4).fill(TABLE.column));
  expect(height - centres.at(-1)!).toBe(TABLE.column / 2 + 8);
});
