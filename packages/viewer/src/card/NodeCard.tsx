import { ArrowUpRight, GitBranch } from 'lucide-react';
import { CARD, cardSize, type DiagramNode } from '@stackmap/core';
import { CardFooter, CardHeader, ring, tintOf } from './CardParts';

export function NodeCard({ node }: { node: DiagramNode }) {
  const { type, card } = node;
  const tint = tintOf(type);
  const { height } = cardSize(card);

  return (
    <div
      data-testid="node-card"
      data-node-id={node.id}
      data-type={type}
      className="flex flex-col overflow-hidden font-sans"
      style={{ width: CARD.width, height, borderRadius: CARD.radius, background: tint('fill'), ...ring(tint('border')) }}
    >
      <CardHeader node={node} />

      {!!card.rows?.length && (
        <div data-testid="card-rows" className="shrink-0" style={{ paddingBlock: CARD.rowsPad }}>
          {card.rows.map((row, i) => (
            <div key={i} className="flex items-center justify-between gap-3 px-4 text-[12px]" style={{ height: CARD.row }}>
              <span className="truncate text-fg-muted" title={row.label}>
                {row.label}
              </span>
              <span className={`max-w-[55%] shrink-0 truncate text-fg ${row.mono ? 'font-mono' : ''}`} title={row.value}>
                {row.value}
              </span>
            </div>
          ))}
        </div>
      )}

      {!!card.stats?.length && (
        <div className="shrink-0 px-3" style={{ marginBottom: CARD.statsGap }}>
          <div
            data-testid="card-stats"
            className="flex flex-col overflow-hidden rounded-[10px]"
            style={{
              height: CARD.statsTiles + (card.statsNote ? CARD.statsNote : 0),
              background: tint('tile'),
              ...ring(tint('border')),
            }}
          >
            <div
              className="grid gap-1.5 p-1.5"
              style={{ height: CARD.statsTiles, gridTemplateColumns: `repeat(${card.stats.length}, minmax(0, 1fr))` }}
            >
              {card.stats.map((stat, i) => (
                <div key={i} className="flex min-w-0 flex-col justify-center rounded-lg bg-stage px-2.5">
                  <span className="truncate text-[15px] leading-5 font-medium text-fg tabular-nums" title={stat.value}>
                    {stat.value}
                  </span>
                  <span className="truncate text-[11px] leading-4 text-fg-muted" title={stat.label}>
                    {stat.label}
                  </span>
                </div>
              ))}
            </div>
            {card.statsNote && (
              <div className="flex items-center gap-1.5 px-3 text-[11.5px] text-fg-muted" style={{ height: CARD.statsNote }}>
                <GitBranch size={12} strokeWidth={1.75} aria-hidden="true" />
                <span className="truncate" title={card.statsNote}>
                  {card.statsNote}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <CardFooter node={node} />

      {card.cta && (
        <div data-testid="card-cta" className="shrink-0 px-3" style={{ height: CARD.cta }}>
          {card.cta.href ? (
            <a
              href={card.cta.href}
              // Not a tab stop inside the card (nested interactive); the inspector repeats the link.
              tabIndex={-1}
              target="_blank"
              rel="noreferrer"
              className="flex h-9 items-center justify-between rounded-lg px-3 text-[13px] font-medium text-fg"
              style={{ background: tint('tile') }}
            >
              <span className="truncate" title={card.cta.label}>
                {card.cta.label}
              </span>
              <ArrowUpRight size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: tint('accent') }} />
            </a>
          ) : (
            // No link: same tile, but no arrow promising navigation that isn't there.
            <div className="flex h-9 items-center rounded-lg px-3 text-[13px] font-medium text-fg" style={{ background: tint('tile') }}>
              <span className="truncate" title={card.cta.label}>
                {card.cta.label}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
