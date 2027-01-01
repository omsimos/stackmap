import type { Cardinality, DiagramDraft, DiagramEdge, TableColumn } from './types';

/** How many rows on one side of a relation go with a row on the other. */
export type RelationEnd = 'one' | 'zero-or-one' | 'zero-or-many';

/** The room a relation's end symbol takes: along its line from the card, and to either side of it. */
export const RELATION_SYMBOL = { length: 20, half: 6 } as const;

const columnOf = (d: DiagramDraft, table: string, name: string | undefined): TableColumn | undefined =>
  name === undefined ? undefined : d.nodes.find((n) => n.id === table)?.card.columns?.find((c) => c.name === name);

/** Whether a table holds each value of this column at most once. */
const holdsOnce = (d: DiagramDraft, table: string, column: TableColumn) =>
  column.unique || (column.pk && d.nodes.find((n) => n.id === table)!.card.columns!.filter((c) => c.pk).length === 1);

export interface Relation {
  cardinality: Cardinality;
  from: RelationEnd;
  to: RelationEnd;
}

/**
 * A relation's cardinality and what it says about each end. Left out, the cardinality follows from the columns: the
 * side holding the foreign key has many rows, or one where that column is unique, and the referenced side is optional
 * where it is nullable. The foreign key is the `from` side's, unless only the `to` column is marked `fk`.
 * `known` holds relations by edge id that the columns of `d` would get wrong (see `DiagramChanges`).
 */
export function relationOf(d: DiagramDraft, e: DiagramEdge, known?: Record<string, Relation>): Relation {
  if (known && Object.hasOwn(known, e.id)) return known[e.id]!;
  const [from, to] = [columnOf(d, e.from, e.fromColumn), columnOf(d, e.to, e.toColumn)];
  const heldByTo = e.cardinality === 'one-to-many' || (e.cardinality !== 'many-to-one' && !!to?.fk && !from?.fk);
  const [table, key] = heldByTo ? [e.to, to] : [e.from, from];
  const derived = key && holdsOnce(d, table, key) ? 'one-to-one' : heldByTo ? 'one-to-many' : 'many-to-one';
  const cardinality = e.cardinality ?? derived;
  if (cardinality === 'many-to-many') return { cardinality, from: 'zero-or-many', to: 'zero-or-many' };
  const holder: RelationEnd = cardinality === 'one-to-one' ? 'zero-or-one' : 'zero-or-many';
  const referenced: RelationEnd = key?.nullable ? 'zero-or-one' : 'one';
  return heldByTo ? { cardinality, from: referenced, to: holder } : { cardinality, from: holder, to: referenced };
}
