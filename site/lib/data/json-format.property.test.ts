import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatJson } from './json-format';

const WIDTH = 72;

/** A printed line without its indent, key and trailing comma. */
const valueOn = (line: string) => line.trim().replace(/^"(?:[^"\\]|\\.)*": /, '').replace(/,$/, '');

/** The containers printed over several lines: where each opens, and what it would be on one. */
function broken(lines: string[]): { line: string; joined: string }[] {
  const found: { line: string; joined: string }[] = [];
  const open: { line: string; parts: string[] }[] = [];
  const add = (part: string) => open.at(-1)?.parts.push(part);
  for (const line of lines) {
    if (/[[{]$/.test(valueOn(line)) && !/^"/.test(valueOn(line))) {
      open.push({ line, parts: [] });
    } else if (/^\s*[\]}],?$/.test(line) && open.length > 0) {
      const { line: first, parts } = open.pop()!;
      const pad = first.endsWith('{') ? ' ' : '';
      const joined = `${first}${pad}${parts.join(' ')}${pad}${line.trim()}`;
      found.push({ line: first, joined });
      add(joined.trim());
    } else add(line.trim());
  }
  return found;
}

/** What cannot be broken up any further, however long its line is. */
const alone = (printed: string) => ['[', '{', '[]', '{}'].includes(printed) || typeof JSON.parse(printed) !== 'object';

/** Values of every shape, among them objects and arrays that only just fit on a line, or only just don't. */
const key = fc.oneof({ weight: 5, arbitrary: fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 12 }) }, fc.integer({ min: 60, max: 72 }).map((n) => 'k'.repeat(n)));
const snug = fc.tuple(fc.integer({ min: 20, max: 40 }), fc.integer({ min: 20, max: 40 })).map((lengths) => lengths.map((n) => 'a'.repeat(n)));
const { value } = fc.letrec<{ value: unknown }>((tie) => ({
  value: fc.oneof(
    { maxDepth: 4, withCrossShrink: true },
    fc.string({ unit: fc.constantFrom('a', 'b', ' ', '"', '{', ']'), maxLength: 30 }),
    fc.integer(),
    snug,
    fc.array(tie('value'), { maxLength: 5 }),
    fc.dictionary(key, tie('value'), { maxKeys: 5 }),
  ),
}));

describe('formatJson', () => {
  it('prints what JSON.parse reads back as the same value', async () => {
    await fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expect(JSON.parse(formatJson(value))).toEqual(JSON.parse(JSON.stringify(value)));
      }),
    );
  });

  it('runs past the width only where nothing on the line could be broken up', async () => {
    await fc.assert(
      fc.property(value, (v) => {
        for (const line of formatJson(v).split('\n').filter((l) => l.length > WIDTH)) {
          expect(alone(valueOn(line)), line).toBe(true);
        }
      }),
    );
  });

  it('never prints a blank line, however long the key of an empty object or array', async () => {
    await fc.assert(
      fc.property(value, (v) => {
        for (const line of formatJson(v).split('\n')) expect(line.trim()).not.toBe('');
      }),
      { numRuns: 1000 },
    );
  });

  it('breaks an object or array only when it would not fit on its line', async () => {
    await fc.assert(
      fc.property(value, (v) => {
        for (const { joined } of broken(formatJson(v).split('\n'))) expect(joined.length, joined).toBeGreaterThan(WIDTH);
      }),
    );
  });
});
