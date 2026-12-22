import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { locateJsonError } from '../src/json-error';

const parses = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};
/** The position as an offset. The scanner finds nothing wrong only by reaching the end and expecting it. */
const offsetOf = (text: string) => {
  const { line, column, expected } = locateJsonError(text);
  const at = text.split('\n').slice(0, line - 1).reduce((n, l) => n + l.length + 1, 0) + column - 1;
  return { at, clean: at === text.length && expected === 'end of input' };
};
/** Whether more text could still make `text` valid: V8 then complains only about the end. */
const canContinue = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch (e) {
    const { message } = e as Error;
    return /^(Unexpected end|Unterminated string)/.test(message) || message.includes(`at position ${text.length} `);
  }
};
const reach = (text: string) => {
  let n = text.length;
  while (!canContinue(text.slice(0, n))) n--;
  return n;
};

const ALPHABET = ['{', '}', '[', ']', '"', ',', ':', '1', '0', '-', '.', 'e', 't', '\\', 'u', ' ', '\n'];
function* strings(length: number): Generator<string> {
  if (length === 0) return void (yield '');
  for (const head of strings(length - 1)) for (const c of ALPHABET) yield head + c;
}

const PUNCTUATION = [...'{}[]",:\\\n\t 01-.eEtfnu/'];
/** A valid document with a few characters removed, added or replaced. */
const damaged = fc
  .tuple(
    fc.json({ maxDepth: 3 }),
    fc.constantFrom(undefined, 1, 2),
    fc.array(fc.record({ at: fc.nat(), cut: fc.nat(2), add: fc.oneof(fc.constantFrom('', ...PUNCTUATION), fc.string({ maxLength: 2 })) }), { minLength: 1, maxLength: 2 }),
  )
  .map(([json, indent, edits]) =>
    edits.reduce((s, { at, cut, add }) => {
      const i = at % (s.length + 1);
      return s.slice(0, i) + add + s.slice(i + cut);
    }, JSON.stringify(JSON.parse(json), null, indent)),
  );

describe('locateJsonError', () => {
  it('finds a mistake in every short text JSON.parse refuses, and in none it takes', () => {
    for (let length = 0; length <= 4; length++)
      for (const text of strings(length)) if (offsetOf(text).clean !== parses(text)) expect.fail(`disagrees with JSON.parse on ${JSON.stringify(text)}`);
  });

  it('finds a mistake in every damaged document JSON.parse refuses, and in none it takes', async () => {
    await fc.assert(
      fc.property(damaged, (text) => {
        expect(offsetOf(text).clean).toBe(parses(text));
      }),
      { numRuns: 1000 },
    );
  });

  it('points at the first character that cannot follow, or at the start of the word or number it breaks', async () => {
    await fc.assert(
      fc.property(damaged, (text) => {
        fc.pre(!parses(text));
        const { at } = offsetOf(text);
        const end = reach(text);
        expect(at).toBeLessThanOrEqual(end);
        expect(text.slice(at, end)).toMatch(/^[\w.+-]*$/);
      }),
      { numRuns: 1000 },
    );
  });

  it('says what is wrong at any depth of nesting', async () => {
    const inside = fc.array(fc.constantFrom('[', '{"k":'), { minLength: 1, maxLength: 4 });
    await fc.assert(
      fc.property(inside, fc.integer({ min: 1, max: 100_000 }), (unit, times) => {
        const text = unit.join('').repeat(times);
        expect(locateJsonError(text)).toEqual({ line: 1, column: text.length + 1, expected: 'a value' });
        const closed = [...text.replaceAll('"k":', '')].reverse().map((c) => (c === '[' ? ']' : '}')).join('');
        expect(offsetOf(`${text}1${closed}`).clean).toBe(true);
        expect(locateJsonError(`${text}1${closed}]`)).toMatchObject({ column: text.length + closed.length + 2, expected: 'end of input' });
      }),
      { numRuns: 10, examples: [[['['], 100_000]] },
    );
  });

  it('counts lines from the top of the file and columns from the start of the line', async () => {
    await fc.assert(
      fc.property(damaged, fc.nat(5), fc.nat(5), (text, lines, spaces) => {
        fc.pre(!parses(text));
        const plain = locateJsonError(text);
        const moved = locateJsonError('\n'.repeat(lines) + ' '.repeat(spaces) + text);
        expect(moved).toEqual({ ...plain, line: plain.line + lines, column: plain.line === 1 ? plain.column + spaces : plain.column });
      }),
    );
  });
});
