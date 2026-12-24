import { cardTextSlots, measureText, shownText, usesCompactCards, type CardData, type CardVariant, type DiagramDraft } from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { LIMITS } from '../schema';

const round = (n: number) => Math.round(n * 10) / 10;

/** Whether a card shows all of its text. */
export const showsAll = (card: CardData, variant: CardVariant): boolean =>
  cardTextSlots(card, variant).every((slot) => measureText(shownText(slot.text), slot.face, slot.size) <= slot.maxWidth);

/** Whether a full card has room for one more row, saying `value`. */
export const takesRow = (card: CardData, value: string): boolean => (card.rows?.length ?? 0) < LIMITS.rows && showsAll({ title: '', rows: [{ label: '', value }] }, 'full');

/** Text that the card would truncate with an ellipsis, measured headlessly with Geist metrics. */
export function cardFitDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const variant = usesCompactCards(d) ? 'compact' : 'full';
  d.nodes.forEach((n, i) => {
    for (const slot of cardTextSlots(n.card, variant)) {
      const shown = shownText(slot.text);
      const width = measureText(shown, slot.face, slot.size);
      if (width <= slot.maxWidth) continue;
      const chars = [...shown];
      let maxChars = 0;
      while (maxChars < chars.length && measureText(chars.slice(0, maxChars + 1).join(''), slot.face, slot.size) <= slot.maxWidth) maxChars++;
      const header = slot.path === '/title' || slot.path === '/subtitle';
      // A row label's budget is whatever its value leaves, so shortening the value also works, if a short one leaves enough.
      const row = n.card.rows?.[Number(/^\/rows\/(\d+)\/label$/.exec(slot.path)?.[1])];
      const crowded = row && showsAll({ title: '', rows: [{ ...row, value: [...shownText(row.value)][0]! }] }, 'full');
      out.push({
        code: 'card-fit/overflow',
        severity: 'error',
        subject: `/nodes/${i}/card${slot.path}`,
        message: `"${slot.text}" is ${round(width)}px wide; this slot fits ${round(slot.maxWidth)}px (~${maxChars} characters)`,
        evidence: { text: slot.text, width: round(width), maxWidth: round(slot.maxWidth), maxChars },
        allowedFixes: [
          `shorten to at most ${maxChars} characters`,
          ...(header && variant === 'full' && takesRow(n.card, '') ? ['move the detail into a card row'] : []),
          ...(header && variant === 'compact' ? ['move the detail into an evidence note'] : []),
          ...(crowded ? [`shorten the value at /nodes/${i}/card${slot.path.replace(/label$/, 'value')} to give the label room`] : []),
        ],
      });
    }
  });
  return out;
}
