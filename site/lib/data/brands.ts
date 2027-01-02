import { BRANDS } from '../../../packages/viewer/src/icons/brands.gen';

const BRAND_KEY = /"brand":"([a-z0-9]+)"/g;

/** The marks in the site's own diagrams: pages load these in place of the whole ~1 MB set. */
export function usedBrands(diagrams: unknown): typeof BRANDS {
  const used = new Set([...JSON.stringify(diagrams).matchAll(BRAND_KEY)].map((m) => m[1]!));
  return Object.fromEntries(Object.entries(BRANDS).filter(([slug]) => used.has(slug)));
}

export const brandTitles = (): Record<string, string> => Object.fromEntries(Object.entries(BRANDS).map(([slug, { title }]) => [slug, title]));

/** Every mark in one file, drawn with `<use href="/brands.svg#slug">`. */
export const brandSprite = (): string =>
  `<svg xmlns="http://www.w3.org/2000/svg">${Object.entries(BRANDS)
    .map(([slug, { path }]) => `<symbol id="${slug}" viewBox="0 0 24 24"><path d="${path}"/></symbol>`)
    .join('')}</svg>\n`;
