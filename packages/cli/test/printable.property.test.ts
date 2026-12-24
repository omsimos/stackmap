import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { printable, printableJson } from '../src/printable';
import { CONTROL, text } from './arbitraries';

const anyText = fc.oneof(text(20), fc.string({ unit: 'binary' }), fc.string({ unit: fc.integer({ min: 0, max: 0xffff }).map((c) => String.fromCharCode(c)) }));

describe('printable', () => {
  it('swaps each control for one U+FFFD and leaves every other character where it was', async () => {
    await fc.assert(
      fc.property(anyText, (raw) => {
        const shown = printable(raw);
        expect(shown).not.toMatch(CONTROL);
        expect(shown).toHaveLength(raw.length);
        for (let i = 0; i < raw.length; i++) expect(shown[i]).toBe(CONTROL.test(raw[i]!) ? '\ufffd' : raw[i]);
      }),
      { numRuns: 500 },
    );
  });
});

describe('printableJson', () => {
  it('has no control beyond its line breaks, and reads back as the same value', async () => {
    await fc.assert(
      fc.property(fc.dictionary(anyText, anyText), (value) => {
        const json = printableJson(value);
        for (const line of json.split('\n')) expect(line).not.toMatch(CONTROL);
        expect(JSON.parse(json)).toEqual(JSON.parse(JSON.stringify(value)));
      }),
      { numRuns: 500 },
    );
  });
});
