import { describe, expect, it } from 'vitest';
import { contrastRatio as contrast, NODE_TYPES, tokens } from '@stackmap/core';
import { paletteFor } from '../../src/view/palette';

describe.each(['dark', 'light'] as const)('%s palette', (theme) => {
  const p = paletteFor(theme);
  const page = tokens[theme].page;
  const styles = [p.text, p.muted, p.edge, p.faint, p.group, p.selected, p.link, ...Object.values(p.tone)];

  it('keeps text readable on the page', () => {
    for (const s of [p.text, p.muted]) expect(contrast(s.fg!, page)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps lines and accents visible on the page', () => {
    for (const fg of [p.edge.fg, p.group.fg, p.link.fg, ...Object.values(p.tone).map((s) => s.fg), ...NODE_TYPES.map(p.accent)])
      expect(contrast(fg!, page)).toBeGreaterThanOrEqual(3);
  });

  it('keeps faint lines quieter than edges, yet visible', () => {
    expect(contrast(p.faint.fg!, page)).toBeLessThan(contrast(p.edge.fg!, page));
    expect(contrast(p.faint.fg!, page)).toBeGreaterThan(1.5);
  });

  it('gives every node type a quiet color for the overview', () => {
    for (const type of NODE_TYPES) expect(p.quiet(type)).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('keeps text readable on every surface and card', () => {
    const { page, raised, overlay, highlight, group } = p.surface;
    const grounds = [page, raised, overlay, highlight, group, ...NODE_TYPES.map((t) => p.card(t).fill)];
    for (const bg of grounds) for (const s of [p.text, p.muted]) expect(contrast(s.fg!, bg), `${s.fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    expect(contrast(p.surface.onPill, p.surface.pill)).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps each type label readable on its chip', () => {
    for (const type of NODE_TYPES) {
      const { accent, tile } = p.card(type);
      expect(contrast(accent, tile), type).toBeGreaterThanOrEqual(3);
    }
  });

  it('never paints a background', () => {
    for (const s of styles) expect(s).not.toHaveProperty('bg');
  });
});
