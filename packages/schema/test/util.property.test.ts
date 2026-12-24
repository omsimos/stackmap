import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { ID_PATTERN } from '../src/schema';
import { closest, levenshtein, pointer, toId } from '../src/util';

const anyText = fc.string({ unit: 'grapheme' });
const word = fc.string({ unit: fc.constantFrom('a', 'b', 'c', 'B'), maxLength: 9 });

it('any text yields a valid id, and a valid id yields itself', async () => {
  await fc.assert(
    fc.property(anyText, (s) => {
      expect(toId(s)).toMatch(ID_PATTERN);
    }),
  );
  await fc.assert(
    fc.property(fc.stringMatching(ID_PATTERN), (id) => {
      expect(toId(id)).toBe(id.replace(/-+$/, ''));
    }),
  );
});

it('a pointer leads back to the path it was made from', async () => {
  await fc.assert(
    fc.property(fc.array(fc.oneof(anyText, fc.constantFrom('~', '/', '~1', '~0', ''))), (path) => {
      const read = pointer(path)
        .split('/')
        .slice(1)
        .map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));
      expect(read).toEqual(path);
    }),
  );
});

describe('edit distance', () => {
  it('is a metric: zero only between equals, the same both ways, never longer than a detour', async () => {
    await fc.assert(
      fc.property(word, word, word, (a, b, c) => {
        expect(levenshtein(a, b) === 0).toBe(a === b);
        expect(levenshtein(a, b)).toBe(levenshtein(b, a));
        expect(levenshtein(a, c)).toBeLessThanOrEqual(levenshtein(a, b) + levenshtein(b, c));
      }),
    );
  });

  it('is one for any single insertion, deletion or change', async () => {
    await fc.assert(
      fc.property(word, fc.nat(9), fc.constantFrom('x', ''), fc.nat(1), (s, at, put, drop) => {
        const next = s.slice(0, at) + put + s.slice(at + drop);
        expect(levenshtein(s, next)).toBe(next === s ? 0 : 1);
      }),
    );
  });
});

it('suggestions are known names, nearest first, and none nearer is left out', async () => {
  const near = word.chain((target) => fc.tuple(fc.constant(target), fc.array(fc.tuple(fc.nat(9), fc.string({ unit: fc.constantFrom('a', 'x'), maxLength: 3 })).map(([at, more]) => target.slice(0, at) + more + target.slice(at)))));
  await fc.assert(
    fc.property(near, fc.array(word), fc.integer({ min: 1, max: 4 }), ([target, similar], others, n) => {
      const known = [...similar, ...others];
      const far = (c: string) => levenshtein(target.toLowerCase(), c.toLowerCase());
      const found = closest(target, known, n);
      expect(new Set(found).size).toBe(found.length);
      expect(found.map(far)).toEqual(found.map(far).sort((a, b) => a - b));
      const missed = known.filter((c) => !found.includes(c));
      const limit = found.length === n ? far(found.at(-1)!) : target.length <= 4 ? 2 : Math.max(3, Math.floor(target.length / 3) + 1);
      for (const c of missed) expect(far(c), c).toBeGreaterThanOrEqual(limit);
      for (const c of found) expect(known).toContain(c);
    }),
  );
});
