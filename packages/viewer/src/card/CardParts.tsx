import { Layers, MapPin, ShieldCheck } from 'lucide-react';
import type { CSSProperties } from 'react';
import { CARD, type DiagramNode, type FooterIcon, type FooterItem, type NodeType } from '@stackmap/core';
import { BrandIcon, hasBrand } from '../icons/BrandIcon';
import { TypeIcon } from '../icons/TypeIcon';

export const tintOf = (type: NodeType) => (key: 'fill' | 'border' | 'tile' | 'accent') => `var(--sm-${type}-${key})`;

const FOOTER_ICONS = { region: MapPin, secure: ShieldCheck, members: Layers } satisfies Record<FooterIcon, unknown>;

/** Inset shadows instead of borders: outlines must not change the fixed section heights. */
export const ring = (color: string): CSSProperties => ({ boxShadow: `inset 0 0 0 1px ${color}` });

function Footer({ item, align }: { item?: FooterItem; align: 'left' | 'right' }) {
  if (!item) return <span />;
  const Icon = item.icon ? FOOTER_ICONS[item.icon] : null;
  return (
    <span className={`flex min-w-0 items-center gap-1.5 ${align === 'right' ? 'justify-end' : ''}`}>
      {Icon && <Icon size={13} strokeWidth={1.75} aria-hidden="true" className="shrink-0" />}
      <span className="truncate" title={item.text}>
        {item.text}
      </span>
    </span>
  );
}

export function CardHeader({ node: { type, card } }: { node: DiagramNode }) {
  const tint = tintOf(type);
  return (
    <header className="flex shrink-0 items-center gap-3 px-4" style={{ height: CARD.header }}>
      <div
        className="grid size-9 shrink-0 place-items-center rounded-[10px]"
        style={{ background: tint('tile'), color: tint('accent') }}
      >
        {card.brand && hasBrand(card.brand) ? <BrandIcon slug={card.brand} size={17} /> : <TypeIcon type={type} size={17} />}
      </div>
      <div className="min-w-0">
        <div className="truncate text-[13.5px] leading-5 font-medium text-fg" title={card.title}>
          {card.title}
        </div>
        {card.subtitle && (
          <div className="truncate text-[12px] leading-4 text-fg-muted" title={card.subtitle}>
            {card.subtitle}
          </div>
        )}
      </div>
    </header>
  );
}

export function CardFooter({ node: { type, card } }: { node: DiagramNode }) {
  if (!card.footer) return null;
  return (
    <footer
      data-testid="card-footer"
      className="grid shrink-0 grid-cols-2 items-center gap-3 px-4 text-[12px] text-fg-muted"
      style={{ height: CARD.footer, boxShadow: `inset 0 1px 0 ${tintOf(type)('border')}` }}
    >
      <Footer item={card.footer.left} align="left" />
      <Footer item={card.footer.right} align="right" />
    </footer>
  );
}
