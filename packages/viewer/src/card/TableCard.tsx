import { CARD, cardSize, columnBadges, NULLABLE_MARK, TABLE, type Change, type ChangeStatus, type DiagramNode, type TableColumn } from '@stackmap/core';
import { changeColor, ChangeSign } from './ChangeMark';
import { CardFooter, CardHeader, ring, tintOf } from './CardParts';

function Column({ column, tile, status }: { column: TableColumn; tile: string; status?: ChangeStatus }) {
  return (
    <div
      data-column={column.name}
      data-change={status}
      className="relative flex items-center px-4"
      style={{ height: TABLE.column, background: status && `color-mix(in srgb, ${changeColor(status)} 12%, transparent)` }}
    >
      {status && (
        <span className="absolute left-0.5 flex">
          <ChangeSign status={status} />
        </span>
      )}
      <span className={`truncate text-[12.5px] text-fg ${column.pk ? 'font-medium' : ''} ${status === 'removed' ? 'line-through' : ''}`} title={column.name}>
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

/** `changed`: in a comparison, the columns that differ between the versions. */
export function TableCard({ node, changed }: { node: DiagramNode; changed?: Change['columns'] }) {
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
            <Column key={column.name} column={column} tile={tint('tile')} status={changed?.find((c) => c.name === column.name)?.status} />
          ))}
        </div>
      )}
      <CardFooter node={node} />
    </div>
  );
}
