import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FONT_METRICS, type FontFace } from '../src/font-metrics.gen';
import { kerningPairs, measureText, textWidths } from '../src/text-measure';
import { asciiText, text } from './arbitraries';

const FACES = Object.keys(FONT_METRICS.faces) as FontFace[];
const face = fc.constantFrom(...FACES);
const size = fc.constantFrom(11, 11.5, 12, 13, 13.5, 15);
const advance = (f: FontFace, ch: string, px: number) => (FONT_METRICS.faces[f][ch.codePointAt(0)!]! * px) / 1000;
const PRINTABLE = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCharCode(0x20 + i));

const codePoints = (matches: (ch: string, cp: number) => boolean) => {
  const out: string[] = [];
  for (let cp = 0xa0; cp <= 0x10ffff; cp++) {
    if (cp >= 0xd800 && cp <= 0xdfff) continue;
    const ch = String.fromCodePoint(cp);
    if (matches(ch, cp)) out.push(ch);
  }
  return out;
};
const inFont = (cp: number) => cp in FONT_METRICS.faces.sans400;
const invisible = /[\p{Mn}\p{Me}\p{Cf}]/u;
const pictograph = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
const MARKS = codePoints((ch, cp) => cp <= 0xffff && invisible.test(ch) && !pictograph.test(ch) && !inFont(cp));
const PICTOGRAPHS = codePoints((ch, cp) => pictograph.test(ch) && !inFont(cp));
const WIDE = codePoints((ch, cp) => /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u.test(ch) && !invisible.test(ch) && !pictograph.test(ch) && !inFont(cp));

describe('a text is never measured narrower than a browser draws it', () => {
  it('not where glyphs keep fractional widths and kern', async () => {
    await fc.assert(
      fc.property(asciiText, face, size, (t, f, px) => {
        const chars = [...t];
        const kern = chars.slice(1).reduce((sum, ch, i) => sum + ((kerningPairs(f)[chars[i]!.charCodeAt(0) * 0x10000 + ch.charCodeAt(0)] ?? 0) * px) / 1000, 0);
        expect(measureText(t, f, px)).toBeGreaterThanOrEqual(chars.reduce((sum, ch) => sum + advance(f, ch, px), 0) + kern - 1e-6);
      }),
    );
  });

  it('not where every glyph snaps to a whole pixel and hinting adds one', async () => {
    await fc.assert(
      fc.property(asciiText.filter((t) => t.length > 0), face, size, (t, f, px) => {
        expect(measureText(t, f, px)).toBeGreaterThanOrEqual([...t].reduce((sum, ch) => sum + Math.round(advance(f, ch, px)), 0) + 1);
      }),
    );
  });

  it('not where a system font fills in: 1.02em for CJK, 1.28em for emoji', async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...WIDE), fc.constantFrom(...PICTOGRAPHS), face, size, (cjk, emoji, f, px) => {
        expect(textWidths(cjk, f, px).exact).toBeGreaterThanOrEqual(1.02 * px);
        expect(textWidths(emoji, f, px).exact).toBeGreaterThanOrEqual(1.28 * px);
      }),
    );
  });
});

it('kerning joins only characters of the font', async () => {
  const outside = fc.oneof(fc.constantFrom(...WIDE, ...PICTOGRAPHS), fc.integer({ min: 0x20000, max: 0x200ff }).map((cp) => String.fromCodePoint(cp)));
  await fc.assert(
    fc.property(fc.constantFrom(...PRINTABLE), outside, face, fc.boolean(), (inside, out, f, first) => {
      const w = (t: string) => textWidths(t, f, 1000).exact;
      expect(w(first ? inside + out : out + inside)).toBeCloseTo(w(inside) + w(out), 6);
    }),
    { numRuns: 2000 },
  );
});

it('a character outside the font counts once, however many code units it takes', async () => {
  await fc.assert(
    fc.property(fc.constantFrom(...WIDE, ...PICTOGRAPHS), face, size, (ch, f, px) => {
      expect(textWidths(ch, f, px).exact).toBeLessThan(2 * px);
    }),
  );
});

it('joiners, variation selectors and combining marks add no width wherever a text ends', async () => {
  await fc.assert(
    fc.property(text, fc.array(fc.constantFrom(...MARKS), { minLength: 1, maxLength: 4 }), face, size, (t, marks, f, px) => {
      expect(measureText(t + marks.join(''), f, px)).toBe(measureText(t, f, px));
    }),
  );
});

describe('a longer text is never narrower, so a character budget is an upper bound', () => {
  it('for every pair of printable characters in every face', () => {
    const shrinking = FACES.flatMap((f) => PRINTABLE.flatMap((a) => PRINTABLE.filter((b) => textWidths(a + b, f, 1000).exact < textWidths(a, f, 1000).exact).map((b) => `${f} ${a}${b}`)));
    expect(shrinking).toEqual([]);
  });

  it('for any text', async () => {
    await fc.assert(
      fc.property(text, text, face, size, (a, b, f, px) => {
        expect(measureText(a + b, f, px)).toBeGreaterThanOrEqual(measureText(a, f, px) - 1e-6);
      }),
    );
  });
});
