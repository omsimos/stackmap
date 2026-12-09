/** Digits three pixels across and five down, a row each, left pixel first. */
const DIGITS = [
  ['###', '#.#', '#.#', '#.#', '###'],
  ['.#.', '##.', '.#.', '.#.', '###'],
  ['###', '..#', '###', '#..', '###'],
  ['###', '..#', '###', '..#', '###'],
  ['#.#', '#.#', '###', '..#', '..#'],
  ['###', '#..', '###', '..#', '###'],
  ['###', '#..', '###', '#.#', '###'],
  ['###', '..#', '..#', '.#.', '.#.'],
  ['###', '#.#', '###', '#.#', '###'],
  ['###', '#.#', '###', '..#', '###'],
] as const;
const HALVES = [' ', '▄', '▀', '█'] as const;

/** A whole number drawn in half blocks: three rows, four columns a digit with the gap after it. */
export function bigDigits(value: number): [string, string, string] {
  const glyphs = [...String(Math.max(0, Math.round(value)))].map((ch) => DIGITS[Number(ch)]!);
  const row = (y: number) =>
    glyphs
      .map((glyph) => [0, 1, 2].map((x) => HALVES[(glyph[y * 2]?.[x] === '#' ? 2 : 0) | (glyph[y * 2 + 1]?.[x] === '#' ? 1 : 0)]).join(''))
      .join(' ');
  return [row(0), row(1), row(2)];
}
