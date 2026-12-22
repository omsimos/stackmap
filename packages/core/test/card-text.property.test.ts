import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CARD, cardSize, COMPACT } from '../src/card-metrics';
import { cardTextSlots, shownText } from '../src/card-text';
import { measureText } from '../src/text-measure';
import type { CardData } from '../src/types';
import { blanks, card, text } from './arbitraries';

const INNER = CARD.width - 32;
const at = (value: unknown, path: string) => path.split('/').slice(1).reduce<unknown>((v, key) => (v as Record<string, unknown>)[key], value);
const slotsOf = (c: CardData) => new Map(cardTextSlots(c).map((s) => [s.path, s]));

describe('text slots', () => {
  it('each names the text it measures, once', async () => {
    await fc.assert(
      fc.property(card, fc.constantFrom('full' as const, 'compact' as const), (c, variant) => {
        const slots = cardTextSlots(c, variant);
        for (const s of slots) expect(at(c, s.path), s.path).toBe(s.text);
        expect(new Set(slots.map((s) => s.path)).size).toBe(slots.length);
      }),
    );
  });

  it('each has room for at least one wide character', async () => {
    await fc.assert(
      fc.property(card, fc.constantFrom('full' as const, 'compact' as const), (c, variant) => {
        for (const s of cardTextSlots(c, variant)) expect(measureText('🚀', s.face, s.size), s.path).toBeLessThanOrEqual(s.maxWidth);
      }),
    );
  });

  it('white space a card collapses changes no budget', async () => {
    const padded = fc.record({ label: text, words: fc.array(text, { minLength: 1, maxLength: 3 }), pads: fc.array(blanks, { minLength: 4, maxLength: 4 }), mono: fc.boolean() });
    await fc.assert(
      fc.property(fc.array(padded, { minLength: 1, maxLength: 6 }), (rows) => {
        const budgets = (value: (r: (typeof rows)[number]) => string) =>
          cardTextSlots({ title: 't', rows: rows.map((r) => ({ label: r.label, value: value(r), mono: r.mono })) }).map((s) => s.maxWidth);
        expect(budgets((r) => r.pads[0]! + r.words.map((w, i) => w + r.pads[i + 1]!).join(''))).toEqual(budgets((r) => r.words.join(' ')));
      }),
    );
  });

  // Chromium draws a full-width space 1em wide and a no-break space as wide as a space, however many there are.
  it('white space a card keeps is measured, every one of it', async () => {
    const kept = fc.constantFrom('\u00a0', '\u2003', '\u3000');
    await fc.assert(
      fc.property(text, kept, fc.integer({ min: 1, max: 4 }), (word, space, n) => {
        const width = (t: string) => measureText(shownText(t), 'sans500', 13.5);
        expect(width(word + space.repeat(n) + word)).toBeGreaterThan(width(word + space.repeat(n - 1) + word));
        expect(width(space.repeat(n) + word)).toBeGreaterThan(width(word));
        if (space === '\u3000') expect(width(word + space.repeat(n) + word) - width(word + word)).toBeGreaterThanOrEqual(n * 13);
      }),
    );
  });

  it('a row whose label and value both fit has room for them side by side', async () => {
    await fc.assert(
      fc.property(card, (c) => {
        const slots = slotsOf(c);
        c.rows?.forEach((row, i) => {
          const [label, value] = [slots.get(`/rows/${i}/label`)!, slots.get(`/rows/${i}/value`)!];
          const drawn = Math.min(measureText(shownText(row.value), value.face, value.size), value.maxWidth);
          expect(label.maxWidth + 12 + drawn).toBeCloseTo(INNER, 6);
        });
      }),
    );
  });

  it('a linked call to action gives up its arrow’s width, an unlinked one nothing', async () => {
    await fc.assert(
      fc.property(card, text, (c, label) => {
        const budget = (cta: CardData['cta']) => slotsOf({ ...c, cta }).get('/cta/label')!.maxWidth;
        expect(budget({ label })).toBe(CARD.width - 24 - 24);
        expect(budget({ label }) - budget({ label, href: 'https://acme.dev' })).toBe(15);
      }),
    );
  });
});

describe('card size', () => {
  const height = (c: CardData) => cardSize(c).height;

  it('each section adds its own height, whatever else the card holds', async () => {
    await fc.assert(
      fc.property(card, (c) => {
        const { title, rows, stats, statsNote, footer, cta } = c;
        const sections: Partial<CardData>[] = [{ rows }, { stats, statsNote }, { footer }, { cta }];
        expect(height(c)).toBe(CARD.header + sections.reduce((sum, s) => sum + height({ title, ...s }) - CARD.header, 0));
      }),
    );
  });

  it('a section without text takes no height, an empty footer aside', async () => {
    await fc.assert(
      fc.property(card, (c) => {
        const drawn = new Set(cardTextSlots(c).map((s) => s.path.split('/')[1]!));
        const bands = { rows: { rows: c.rows }, stats: { stats: c.stats, statsNote: c.statsNote }, cta: { cta: c.cta } };
        for (const [name, section] of Object.entries(bands)) expect(height({ title: 't', ...section }) > CARD.header, name).toBe(drawn.has(name));
      }),
    );
  });

  it('a compact card is one of two heights', async () => {
    await fc.assert(
      fc.property(card, (c) => {
        expect(cardSize(c, 'compact')).toEqual({ width: COMPACT.width, height: COMPACT.header + (c.tag ? COMPACT.tagRow : 0) });
      }),
    );
  });
});
