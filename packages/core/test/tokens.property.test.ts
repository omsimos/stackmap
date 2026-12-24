import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { contrastRatio, relativeLuminance } from '../src/contrast';
import { themeVars, tokens, type ThemeName, type ThemeTokens } from '../src/tokens';
import { NODE_TYPES } from '../src/types';

const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`);

describe('contrast', () => {
  it('is the same either way round, 1 at least and 21 at most', async () => {
    await fc.assert(
      fc.property(hex, hex, (a, b) => {
        const ratio = contrastRatio(a, b);
        expect(ratio).toBe(contrastRatio(b, a));
        expect(ratio).toBeGreaterThanOrEqual(1);
        expect(ratio).toBeLessThanOrEqual(21 + 1e-9);
      }),
    );
  });

  it('grows as either colour moves away from the other', async () => {
    await fc.assert(
      fc.property(hex, hex, hex, (a, b, c) => {
        const [dark, mid, light] = [a, b, c].sort((p, q) => relativeLuminance(p) - relativeLuminance(q)) as [string, string, string];
        expect(contrastRatio(dark, light)).toBeGreaterThanOrEqual(Math.max(contrastRatio(dark, mid), contrastRatio(mid, light)));
      }),
    );
  });
});

/** Every pairing the viewer draws, by the contrast it needs: 4.5 for text, 3 for lines, dots and icons. */
function pairings(t: ThemeTokens): [name: string, floor: number, ink: string, surface: string][] {
  const grounds = { page: t.page, stage: t.stage, panel: t.panel, groupFill: t.groupFill };
  const tinted = Object.fromEntries(NODE_TYPES.flatMap((n) => [[`${n}.fill`, t.tints[n].fill], [`${n}.tile`, t.tints[n].tile]]));
  const canvas = Object.entries({ stage: t.stage, groupFill: t.groupFill });
  return [
    ...Object.entries({ ...grounds, ...tinted }).flatMap(([on, s]) => [['text', t.text] as const, ['textMuted', t.textMuted] as const].map(([ink, c]) => [`${ink} on ${on}`, 4.5, c, s] as [string, number, string, string])),
    ...canvas.flatMap(([on, s]) => [['edge', t.edge] as const, ['groupBorder', t.groupBorder] as const, ...NODE_TYPES.map((n) => [`${n}.accent`, t.tints[n].accent] as const)].map(([ink, c]) => [`${ink} on ${on}`, 3, c, s] as [string, number, string, string])),
    ...NODE_TYPES.map((n): [string, number, string, string] => [`${n}.accent on its tile`, 3, t.tints[n].accent, t.tints[n].tile]),
    ['primaryText on primary', 4.5, t.primaryText, t.primary],
  ];
}

describe.each(Object.keys(tokens) as ThemeName[])('%s theme', (theme) => {
  it('every ink meets its contrast floor on every surface it is drawn on', () => {
    const low = pairings(tokens[theme]).filter(([, floor, ink, surface]) => contrastRatio(ink, surface) < floor);
    expect(low.map(([name, floor, ink, surface]) => `${name}: ${contrastRatio(ink, surface).toFixed(2)} < ${floor}`)).toEqual([]);
  });

  it('declares each variable once, the same ones as the other theme', () => {
    const names = (t: ThemeTokens) => [...themeVars(t).matchAll(/(--sm-[\w-]+):/g)].map((m) => m[1]!);
    expect(new Set(names(tokens[theme])).size).toBe(names(tokens[theme]).length);
    expect(names(tokens[theme])).toEqual(names(tokens.light));
  });
});
