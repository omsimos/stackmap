import { CARD, cardSize, columnBadges, NULLABLE_MARK, TABLE, type DiagramNode, type TableColumn } from '@stackmap/core';
import { CardFooter, CardHeader, ring, tintOf } from './CardParts';

function Column({ column, tile }: { column: TableColumn; tile: string }) {
  return (
    <div data-column={column.name} className="flex items-center px-4" style={{ height: TABLE.column }}>
      <span className={`truncate text-[12.5px] text-fg ${column.pk ? 'font-medium' : ''}`} title={column.name}>
        {column.name}
      </span>
      {columnBadges(column).map((badge) => (
        <span key={badge} className="ml-1.5 grid h-4 w-6 shrink-0 place-items-center rounded-[5px] text-[10px] leading-none font-medium text-fg-muted" style={{ background: tile }}>
          {badge}
        </span>
      ))}
      {(column.type || column.nullable) && (
        <span className="ml-auto flex max-w-[calc(45%+12px)] shrink-0 pl-3 font-mono text-[11.5px] text-fg-muted">
          {column.type && (
            <span className="truncate" title={column.type}>
              {column.type}
            </span>
          )}
          {column.nullable && <span className="shrink-0">{NULLABLE_MARK}</span>}
        </span>
      )}
    </div>
  );
}

export function TableCard({ node }: { node: DiagramNode }) {
  const { type, card } = node;
  const tint = tintOf(type);
  return (
    <div
      data-testid="table-card"
      data-node-id={node.id}
      data-type={type}
      className="flex flex-col overflow-hidden font-sans"
      style={{ ...cardSize(card, 'table'), borderRadius: CARD.radius, background: tint('fill'), ...ring(tint('border')) }}
    >
      <CardHeader node={node} />
      {!!card.columns?.length && (
        <div data-testid="card-rows" className="shrink-0" style={{ paddingBlock: CARD.rowsPad, boxShadow: `inset 0 1px 0 ${tint('border')}` }}>
          {card.columns.map((column) => (
            <Column key={column.name} column={column} tile={tint('tile')} />
          ))}
        </div>
      )}
      <CardFooter node={node} />
    </div>
  );
}
