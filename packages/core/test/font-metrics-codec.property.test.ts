import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { FONT_METRICS, type FontFace } from '../src/font-metrics.gen';
import { decodeKerning, decodePairs, encodeKerning, encodePairs, type KerningPairs } from '../src/font-metrics-codec';
import { kerningPairs } from '../src/text-measure';

const printable = fc.integer({ min: 0x20, max: 0x7e });
const adjustment = fc.oneof(fc.integer({ min: -500, max: 500 }), fc.integer({ min: -50_000, max: 50_000 }).map((n) => n / 100), fc.double({ noNaN: true, noDefaultInfinity: true })).map((n) => n + 0 || 0);
const pairs: fc.Arbitrary<KerningPairs> = fc
  .array(fc.tuple(printable, printable, adjustment), { maxLength: 30 })
  .map((ps) => Object.fromEntries(ps.map(([a, b, v]) => [a * 0x10000 + b, v])));

it('pairs survive encoding, as JSON or not', async () => {
  await fc.assert(
    fc.property(pairs, (p) => {
      expect(decodePairs(encodePairs(p))).toEqual(p);
      expect(decodePairs(JSON.parse(JSON.stringify(encodePairs(p))) as string)).toEqual(p);
    }),
  );
});

it('every face decodes to its own pairs, whether it is stored whole or as another face minus some', async () => {
  const faces = fc.tuple(pairs, pairs, fc.func(fc.boolean()), fc.func(fc.boolean())).map(([a, b, keepA, keepB]) => {
    const some = (p: KerningPairs, keep: (k: string) => boolean) => Object.fromEntries(Object.entries(p).filter(([k]) => keep(k))) as KerningPairs;
    return { a, partOfA: some(a, keepA), b, partOfB: some(b, keepB), partOfPart: some(some(a, keepA), keepB) };
  });
  await fc.assert(
    fc.property(faces, (f) => {
      const encoded = encodeKerning(f);
      for (const name of Object.keys(f) as (keyof typeof f)[]) expect(decodeKerning(encoded, name), name).toEqual(f[name]);
    }),
  );
});

it('the shipped table is exactly what the codec writes for the kerning it holds', () => {
  const faces = Object.keys(FONT_METRICS.kerning) as FontFace[];
  expect(encodeKerning(Object.fromEntries(faces.map((f) => [f, kerningPairs(f)])) as Record<FontFace, KerningPairs>)).toEqual(FONT_METRICS.kerning);
});
