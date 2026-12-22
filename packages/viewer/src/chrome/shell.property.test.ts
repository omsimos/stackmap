import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { shell, SHELL, type ShellAction } from './shell';

const on = fc.boolean();
const chromeKeys: fc.Arbitrary<ShellAction> = fc.oneof(
  fc.record({ type: fc.constant('focus' as const), on }),
  fc.record({ type: fc.constant('toolbar' as const), hidden: on }),
);
const present = (value: boolean): ShellAction => ({ type: 'present', on: value });

describe('shell', () => {
  it('hands back after a presentation whatever it found, however often Z and H were pressed during it', () =>
    fc.assert(
      fc.property(fc.array(chromeKeys), fc.array(chromeKeys), (before, during) => {
        const found = before.reduce(shell, SHELL);
        expect(during.reduce(shell, shell(found, present(true)))).toEqual({ ...found, presenting: true });
        expect(shell(during.reduce(shell, shell(found, present(true))), present(false))).toEqual(found);
      }),
    ));

  it('always leaves focus with the toolbar on screen', () =>
    fc.assert(
      fc.property(fc.array(chromeKeys), (before) => {
        const s = shell(shell(before.reduce(shell, SHELL), { type: 'focus', on: true }), { type: 'focus', on: false });
        expect(s).toEqual(SHELL);
      }),
    ));

  it('is the same object after a change to what already is, so nothing re-renders', () =>
    fc.assert(
      fc.property(fc.array(fc.oneof(chromeKeys, on.map(present))), fc.oneof(chromeKeys, on.map(present)), (before, a) => {
        const s = before.reduce(shell, SHELL);
        const next = shell(s, a);
        expect(shell(next, a)).toBe(next);
        if (next !== s) expect(next).not.toEqual(s);
      }),
    ));
});
