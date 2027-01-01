import { cardTextSlots, cardVariant, measureText, shownText, type CardData, type CardVariant, type DiagramDraft, type DiagramNode } from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { LIMITS } from '../schema';

const round = (n: number) => Math.round(n * 10) / 10;

/** Whether a card shows all of its text. */
export const showsAll = (card: CardData, variant: CardVariant): boolean =>
  cardTextSlots(card, variant).every((slot) => measureText(shownText(slot.text), slot.face, slot.size) <= slot.maxWidth);

/** Whether a full card has room for one more row, saying `value`. */
export const takesRow = (card: CardData, value: string): boolean => (card.rows?.length ?? 0) < LIMITS.rows && showsAll({ title: '', rows: [{ label: '', value }] }, 'full');

/**
 * What takes the room of the text at `path`: a row label's budget is whatever its value leaves, and a column name's
 * what its type does. Only where a one-letter one would leave enough.
 */
function crowdedBy(card: CardData, path: string): { field: string; gives: string; path: string } | undefined {
  const [, list, index, gives] = /^\/(rows|columns)\/(\d+)\/(label|name)$/.exec(path) ?? [];
  const first = (s: string) => [...shownText(s)][0]!;
  if (list === 'rows') {
    const row = card.rows![Number(index)]!;
    if (showsAll({ title: '', rows: [{ ...row, value: first(row.value) }] }, 'full')) return { field: 'value', gives: gives!, path: `/rows/${index}/value` };
  }
  if (list === 'columns') {
    const column = card.columns![Number(index)]!;
    if (column.type !== undefined && showsAll({ title: '', columns: [{ ...column, type: first(column.type) }] }, 'table')) return { field: 'type', gives: gives!, path: `/columns/${index}/type` };
  }
  return undefined;
}

function isJoinedColumn(d: DiagramDraft, n: DiagramNode, path: string): boolean {
  const name = n.card.columns?.[Number(/^\/columns\/(\d+)\/name$/.exec(path)?.[1])]?.name;
  return name !== undefined && d.edges.some((e) => (e.from === n.id && e.fromColumn === name) || (e.to === n.id && e.toColumn === name));
}

/** Text that the card would truncate with an ellipsis, measured headlessly with Geist metrics. */
export function cardFitDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const variant = cardVariant(d);
  d.nodes.forEach((n, i) => {
    for (const slot of cardTextSlots(n.card, variant)) {
      const shown = shownText(slot.text);
      const width = measureText(shown, slot.face, slot.size);
      if (width <= slot.maxWidth) continue;
      const chars = [...shown];
      let maxChars = 0;
      while (maxChars < chars.length && measureText(chars.slice(0, maxChars + 1).join(''), slot.face, slot.size) <= slot.maxWidth) maxChars++;
      const header = slot.path === '/title' || slot.path === '/subtitle';
      const roommate = crowdedBy(n.card, slot.path);
      out.push({
        code: 'card-fit/overflow',
        severity: 'error',
        subject: `/nodes/${i}/card${slot.path}`,
        message: `"${slot.text}" is ${round(width)}px wide; this slot fits ${round(slot.maxWidth)}px (~${maxChars} characters)`,
        evidence: { text: slot.text, width: round(width), maxWidth: round(slot.maxWidth), maxChars },
        allowedFixes: [
          `shorten to at most ${maxChars} characters${isJoinedColumn(d, n, slot.path) ? ', in the relations that name it too' : ''}`,
          ...(header && variant === 'full' && takesRow(n.card, '') ? ['move the detail into a card row'] : []),
          ...(header && variant !== 'full' ? ['move the detail into an evidence note'] : []),
          ...(roommate ? [`shorten the ${roommate.field} at /nodes/${i}/card${roommate.path} to give the ${roommate.gives} room`] : []),
        ],
      });
    }
  });
  return out;
}
