import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { foldCase } from '../src/index';

it('finds any run of a text’s characters in it, in capitals or lower case', () => {
  // A capital sigma has two lower-case forms: ς where a word ends, σ elsewhere.
  const character = fc.oneof(fc.constantFrom('Σ', 'σ', 'ς', 'Α', ' '), fc.string({ unit: 'binary', minLength: 1, maxLength: 1 }));
  fc.assert(
    fc.property(fc.array(character, { minLength: 1, maxLength: 8 }), fc.nat(), fc.nat(), fc.boolean(), (characters, from, length, lower) => {
      const start = from % characters.length;
      const run = characters.slice(start, start + 1 + (length % characters.length)).join('');
      expect(foldCase(characters.join(''))).toContain(foldCase(lower ? run.toLowerCase() : run));
    }),
    { numRuns: 1000 },
  );
});
