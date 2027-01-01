import { DEFAULT_TIME_UNIT, formatTime, SPAN, type DiagramNode, type Rect, type SpanLayout, type TimeUnit } from '@stackmap/core';
import { BrandIcon, hasBrand } from '../icons/BrandIcon';
import { TypeIcon } from '../icons/TypeIcon';
import { tintOf } from './CardParts';

export const SPAN_BAR_RADIUS = 5;

/**
 * A span of a waterfall, as wide as its diagram: icon tile, title and subtitle indented under the span that started
 * it, then its bar on the time axis with how long it ran and its tag. Geometry comes from the layout.
 */
export function SpanRow({ node, row, span, unit = DEFAULT_TIME_UNIT }: { node: DiagramNode; row: Rect; span: SpanLayout; unit?: TimeUnit }) {
  const { type, card } = node;
  const tint = tintOf(type);
  const inRow = (bar: Rect) => ({ left: bar.x - row.x, top: bar.y - row.y, width: bar.width, height: bar.height, borderRadius: Math.min(SPAN_BAR_RADIUS, bar.width / 2) });
  return (
    <div data-testid="span-row" data-node-id={node.id} data-type={type} className="relative font-sans" style={{ width: row.width, height: row.height }}>
      <div className="absolute inset-y-0 flex items-center" style={{ left: SPAN.padX + span.depth * SPAN.indent, gap: SPAN.gap }}>
        <div className="grid shrink-0 place-items-center rounded-[8px]" style={{ width: SPAN.tile, height: SPAN.tile, background: tint('tile'), color: tint('accent') }}>
          {card.brand && hasBrand(card.brand) ? <BrandIcon slug={card.brand} size={14} /> : <TypeIcon type={type} size={14} />}
        </div>
        <div style={{ width: SPAN.text }}>
          <div className="truncate text-[13px] leading-[18px] font-medium text-fg" title={card.title}>
            {card.title}
          </div>
          {card.subtitle && (
            <div className="truncate text-[11.5px] leading-4 text-fg-muted" title={card.subtitle}>
              {card.subtitle}
            </div>
          )}
        </div>
      </div>
      {span.was && <div data-testid="span-was" className="absolute border border-dashed" style={{ ...inRow(span.was), borderColor: 'var(--sm-text-muted)' }} />}
      <div data-testid="span-bar" className="absolute" style={{ ...inRow(span.bar), background: tint('accent') }} />
      <div className="absolute inset-y-0 flex items-center whitespace-nowrap" style={{ left: span.label - row.x, gap: SPAN.label.gap }}>
        <span className="font-medium text-fg tabular-nums" style={{ fontSize: SPAN.label.time }}>
          {formatTime(node.duration!, unit)}
        </span>
        {card.tag && (
          <span data-testid="card-tag" className="inline-flex h-[18px] items-center rounded-full text-[11px] font-medium text-fg" style={{ background: tint('tile'), paddingInline: SPAN.label.tagPad }}>
            <span className="truncate" style={{ maxWidth: SPAN.label.tag }} title={card.tag}>
              {card.tag}
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
