import { decodeKerning, type KerningPairs } from './font-metrics-codec';
import { FONT_METRICS, type FontFace } from './font-metrics.gen';

/** The faces NodeCard renders text in (Geist Sans 400/500, tabular-digit 500, Geist Mono 400). */
export type { FontFace };

// Outside the inlined Latin subset the browser falls back to system fonts. Measured in Chromium: CJK
// ≈ 1.02em, colour emoji ≈ 1.26em (macOS) / 1.2–1.28em (Noto). Round up so overflow is never missed.
const FALLBACK_EM = 1.1;
const EMOJI_EM = 1.3;
const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;
// Joiners, variation selectors and combining marks draw nothing themselves (ZWJ emoji, ❤️, é).
const ZERO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}]/u;

/** Kerning pairs are ASCII-only, and only ASCII keys pack without colliding. */
const kerns = (cp: number) => cp >= 0 && cp <= 0x7e;

const decoded = new Map<FontFace, KerningPairs>();
/** A face's pair adjustments in 1/1000 em, decoded from the shipped table on first use. */
export function kerningPairs(face: FontFace): KerningPairs {
  let pairs = decoded.get(face);
  if (!pairs) decoded.set(face, (pairs = decodeKerning(FONT_METRICS.kerning, face)));
  return pairs;
}

/**
 * Rendered width in CSS px, headless: the wider of how macOS/Windows Chromium lays the text out
 * (fractional advances + pair kerning) and how Linux Chromium does (each advance snapped to whole
 * pixels, no kerning — up to ~6% wider for small text). Card-fit must hold on both.
 */
export function measureText(text: string, face: FontFace, sizePx: number): number {
  const { exact, snapped } = textWidths(text, face, sizePx);
  return Math.max(exact, snapped);
}

/** Both platform models, for tests and diagnostics: `exact` (kerned, fractional) and Linux's `snapped`. */
export function textWidths(text: string, face: FontFace, sizePx: number): { exact: number; snapped: number } {
  const advances: Record<number, number | undefined> = FONT_METRICS.faces[face];
  const kerning: Record<number, number | undefined> = kerningPairs(face);
  const em = FONT_METRICS.unitsPerEm;
  let exact = 0;
  let snapped = 0;
  let prev = -1;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const advance = ((advances[cp] ?? (EMOJI.test(ch) ? EMOJI_EM : ZERO_WIDTH.test(ch) ? 0 : FALLBACK_EM) * em) * sizePx) / em;
    const kern = kerns(prev) && kerns(cp) ? ((kerning[prev * 0x10000 + cp] ?? 0) * sizePx) / em : 0;
    exact += advance + kern;
    snapped += Math.round(advance);
    prev = cp;
  }
  // Hinting can push a glyph's snapped advance a pixel past rounding (CI saw "OpenShip Edge" at 83 for 82).
  return { exact, snapped: snapped > 0 ? snapped + 1 : 0 };
}
