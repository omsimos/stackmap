import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cardSize, TABLE, type CardData } from '@stackmap/core';
import { TableCard } from './TableCard';

const columns = [
  { name: 'order_id', type: 'uuid', pk: true, fk: true },
  { name: 'email', type: 'citext', unique: true, nullable: true },
  { name: 'note' },
];
const show = (card: CardData) => {
  render(<TableCard node={{ id: 'a', type: 'table', card }} />);
  return screen.getByTestId('table-card');
};

describe('TableCard', () => {
  it('lists every column with its marks and its type, a question mark after a nullable one', () => {
    const rows = [...show({ title: 'orders', columns }).querySelectorAll('[data-column]')];
    expect(rows.map((r) => [...r.querySelectorAll('span:not(:has(span))')].map((s) => s.textContent))).toEqual([
      ['order_id', 'PK', 'FK', 'uuid'],
      ['email', 'UQ', 'citext', '?'],
      ['note'],
    ]);
  });

  it('grows by one row per column, and is only a header without any', () => {
    const heightOf = (card: CardData) => cardSize(card, 'table').height;
    expect(heightOf({ title: 'a', columns }) - heightOf({ title: 'a', columns: columns.slice(1) })).toBe(TABLE.column);
    expect(show({ title: 'audit_log' }).querySelector('[data-testid="card-rows"]')).toBeNull();
  });
});
