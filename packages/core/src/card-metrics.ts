import { usesCompactCards, type CardData, type DiagramDraft } from './types';

// Every section has a fixed height so layout (Node, no DOM) and the rendered card agree exactly.
export const CARD = {
  width: 280,
  header: 64,
  row: 28,
  rowsPad: 8,
  statsTiles: 60,
  statsNote: 30,
  statsGap: 12,
  footer: 40,
  cta: 48,
  radius: 14,
} as const;

/** Step, state and participant cards (workflow, lifecycle, sequence): title, subtitle, brand, tag. */
export const COMPACT = {
  width: 176,
  header: 60,
  tagRow: 24,
  radius: 12,
} as const;

/** Table cards (database): wider than a full card, since a column's name can't be shortened to fit. */
export const TABLE = {
  width: 320,
  column: 28,
} as const;

/** Span rows (waterfall): an icon tile, title and subtitle indented under the span that started it, then its bar on the time axis. */
export const SPAN = {
  height: 40,
  padX: 8,
  indent: 30,
  tile: 26,
  gap: 10,
  text: 190,
  /** what is written after a bar: its time and tag */
  label: { gap: 8, time: 11.5, tag: 110, tagPad: 7 },
  radius: 10,
  barRadius: 5,
} as const;

export type CardVariant = 'full' | 'compact' | 'table' | 'span';
/** The card a diagram's nodes are drawn as. */
export const cardVariant = (d: Pick<DiagramDraft, 'kind' | 'density'>): CardVariant => 
  d.kind === 'waterfall' ? 'span' : usesCompactCards(d) ? 'compact' : d.kind === 'database' ? 'table' : 'full';

export const CARD_RADIUS: Record<CardVariant, number> = { full: CARD.radius, table: CARD.radius, compact: COMPACT.radius, span: SPAN.radius };

export function cardSize(card: CardData, variant: CardVariant = 'full'): { width: number; height: number } {
  if (variant === 'compact') return { width: COMPACT.width, height: COMPACT.header + (card.tag ? COMPACT.tagRow : 0) };
  if (variant === 'table') {
    const columns = card.columns?.length ? CARD.rowsPad * 2 + card.columns.length * TABLE.column : 0;
    return { width: TABLE.width, height: CARD.header + columns + (card.footer ? CARD.footer : 0) };
  }
  if (variant === 'span') return { width: SPAN.padX + SPAN.tile + SPAN.gap + SPAN.text, height: SPAN.height };
  let height = CARD.header;
  if (card.rows?.length) height += CARD.rowsPad * 2 + card.rows.length * CARD.row;
  if (card.stats?.length) {
    height += CARD.statsTiles + (card.statsNote ? CARD.statsNote : 0) + CARD.statsGap;
  }
  if (card.footer) height += CARD.footer;
  if (card.cta) height += CARD.cta;
  return { width: CARD.width, height };
}

/** How far down its table card a column's row is centred. */
export const columnCentre = (index: number) => CARD.header + CARD.rowsPad + (index + 0.5) * TABLE.column;
