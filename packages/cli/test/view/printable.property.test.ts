import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { printable, printableJson, urlPath, urlWithoutControls } from '../../src/view/printable';
import { text } from '../arbitraries';
import { CONTROL } from './hostile';

const anyText = fc.oneof(text({ controls: true, maxLength: 20 }), fc.string({ unit: 'binary' }), fc.string({ unit: fc.integer({ min: 0, max: 0xffff }).map((c) => String.fromCharCode(c)) }));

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

describe('URLs', () => {
  it('encode any path into segments that decode back to it, less its controls and empty segments', async () => {
    await fc.assert(
      fc.property(anyText, (raw) => {
        const url = urlPath(raw);
        expect(url).toMatch(/^[\w.!~*'()%/-]*$/);
        const kept = Buffer.from([...raw].filter((c) => !CONTROL.test(c)).join('')).toString();
        expect(url.split('/').filter(Boolean).map(decodeURIComponent)).toEqual(kept.split('/').filter(Boolean));
      }),
      { numRuns: 500 },
    );
  });

  it('lose their controls and nothing else', async () => {
    await fc.assert(fc.property(anyText, (raw) => void expect(urlWithoutControls(raw)).toBe([...raw].filter((c) => !CONTROL.test(c)).join(''))));
  });
});
