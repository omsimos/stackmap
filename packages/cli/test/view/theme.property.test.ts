import { PassThrough } from 'node:stream';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { relativeLuminance } from '@stackmap/core';
import { parseOsc11, resolveTheme, themeForBackground, themeFromColorFgBg } from '../../src/view/theme';

const TIMEOUT_MS = 4;
const byte = fc.nat(255);
const colour = fc.tuple(byte, byte, byte);
const hex = (n: number, digits: number) => n.toString(16).padStart(digits, '0');
/** A colour as terminals answer it: two or four digits a channel, ended by BEL or ST. */
const replyFor = ([r, g, b]: [number, number, number], digits: 2 | 4, end: '\x07' | '\x1b\\') =>
  `\x1b]11;rgb:${[r, g, b].map((c) => hex(digits === 4 ? c * 257 : c, digits)).join('/')}${end}`;
const reply = fc.record({ colour, digits: fc.constantFrom(2 as const, 4 as const), end: fc.constantFrom('\x07' as const, '\x1b\\' as const) });
const typed = fc.string({ unit: fc.constantFrom('q', 't', '/', '\x1b', '[', 'A', ';', '1', ']'), maxLength: 4 });
const themeOf = ([r, g, b]: [number, number, number]) => (relativeLuminance(`#${hex(r, 2)}${hex(g, 2)}${hex(b, 2)}`) > 0.5 ? 'light' : 'dark');

const chunksOf = (s: string, cuts: number[]) => {
  const at = [0, ...cuts.map((c) => c % (s.length + 1)).sort((a, b) => a - b), s.length];
  return at.slice(1).map((end, i) => s.slice(at[i], end)).filter(Boolean);
};

describe('parseOsc11', () => {
  it('reads a colour the same whatever its digits, its ending and the bytes around it', async () => {
    await fc.assert(
      fc.property(reply, typed, typed, ({ colour: c, digits, end }, before, after) => {
        const rgb = parseOsc11(`${before}${replyFor(c, digits, end)}${after}`)!;
        expect([rgb.r, rgb.g, rgb.b].map((v) => Math.round(v * 255))).toEqual(c);
        expect(themeForBackground(rgb)).toBe(themeOf(c));
      }),
    );
  });

  it('never throws, and takes nothing but a whole reply', async () => {
    await fc.assert(
      fc.property(reply, fc.nat(), ({ colour: c, digits, end }, cut) => {
        const whole = replyFor(c, digits, end);
        expect(parseOsc11(whole.slice(0, cut % whole.length))).toBeNull();
      }),
    );
  });
});

describe('themeFromColorFgBg', () => {
  it('goes by the last field: 7 and 15 are light, another number dark, anything else unknown', async () => {
    const field = fc.oneof(fc.nat(20).map(String), fc.constantFrom('', 'default', 'x', '-1', '7 '));
    await fc.assert(
      fc.property(fc.array(field, { minLength: 1, maxLength: 3 }), (fields) => {
        const last = fields.at(-1)!;
        expect(themeFromColorFgBg(fields.join(';'))).toBe(/^\d+$/.test(last) ? (['7', '15'].includes(last) ? 'light' : 'dark') : null);
      }),
    );
  });
});

describe('resolveTheme', () => {
  const terminal = fc.record({
    tty: fc.boolean(),
    raw: fc.boolean(),
    flowing: fc.constantFrom('untouched', 'paused', 'flowing'),
    writes: fc.boolean(),
    answer: fc.option(reply, { nil: null }),
    before: typed,
    cuts: fc.array(fc.nat(), { maxLength: 3 }),
    colorFgBg: fc.constantFrom(undefined, '0;15', '15;0'),
  });

  it('answers from the reply, then COLORFGBG, then dark, and leaves the input as it found it', async () => {
    await fc.assert(
      fc.asyncProperty(terminal, async ({ tty, raw, flowing, writes, answer, before, cuts, colorFgBg }) => {
        const input = Object.assign(new PassThrough(), {
          isTTY: tty,
          isRaw: raw,
          setRawMode(on: boolean) {
            this.isRaw = on;
          },
        });
        if (flowing === 'flowing') input.resume();
        if (flowing === 'paused') input.pause();
        const listeners = input.listenerCount('data');
        const output = new PassThrough();
        if (!writes)
          output.write = () => {
            throw new Error('EPIPE');
          };
        const pending = resolveTheme('auto', { input, output, env: { COLORFGBG: colorFgBg }, timeoutMs: answer && writes ? 1000 : TIMEOUT_MS });
        if (answer) for (const chunk of chunksOf(before + replyFor(answer.colour, answer.digits, answer.end), cuts)) input.write(chunk);
        expect(await pending).toBe(writes && answer ? themeOf(answer.colour) : (themeFromColorFgBg(colorFgBg) ?? 'dark'));
        expect(input.isRaw).toBe(raw);
        expect(input.readableFlowing === true).toBe(flowing === 'flowing');
        expect(input.listenerCount('data')).toBe(listeners);
      }),
      { numRuns: 150 },
    );
  });
});
