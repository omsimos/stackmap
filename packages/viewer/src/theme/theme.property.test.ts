import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { applyTheme, readStoredTheme, resolveTheme, THEME_STORAGE_KEY } from './theme';

const choice = fc.constantFrom('light' as const, 'dark' as const);
const stored = fc.option(fc.oneof(choice, fc.string()));
const storage = (value: string | null, broken: boolean) => {
  let held = value;
  const guard = () => {
    if (broken) throw new DOMException('blocked', 'SecurityError');
  };
  return { getItem: () => (guard(), held), setItem: (_: string, v: string) => (guard(), void (held = v)), held: () => held } as unknown as Storage & { held(): string | null };
};

it('the page always gets a theme: a readable choice first, else the system’s, whatever storage holds or throws', () =>
  fc.assert(
    fc.property(stored, fc.boolean(), fc.boolean(), (value, broken, prefersDark) => {
      const theme = resolveTheme(readStoredTheme(storage(value, broken)), prefersDark);
      const readable = !broken && (value === 'light' || value === 'dark');
      expect(theme).toBe(readable ? value : prefersDark ? 'dark' : 'light');
    }),
  ));

it('only an explicit choice is remembered, and it is the one read back', () =>
  fc.assert(
    fc.property(stored, fc.array(fc.tuple(choice, fc.boolean()), { minLength: 1 }), fc.boolean(), (before, changes, broken) => {
      const s = storage(before, broken);
      let kept = before;
      for (const [theme, persist] of changes) {
        applyTheme(theme, { persist, storage: s });
        expect(document.documentElement.dataset.theme).toBe(theme);
        if (persist && !broken) kept = theme;
        expect(s.held()).toBe(kept);
      }
      if (!broken && changes.some(([, persist]) => persist)) expect(readStoredTheme(s)).toBe(changes.findLast(([, persist]) => persist)![0]);
      expect(THEME_STORAGE_KEY).toMatch(/^stackmap:/);
    }),
  ));
