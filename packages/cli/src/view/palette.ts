import { tokens, type EdgeTone, type NodeType, type ThemeName } from '@stackmap/core';

export interface CellStyle { fg?: string; bg?: string; bold?: boolean; dim?: boolean; underline?: boolean; link?: string }
export interface Palette {
  text: CellStyle;
  muted: CellStyle;
  edge: CellStyle;
  /** halfway from an edge to the page: lines that must not crowd out what they connect */
  faint: CellStyle;
  group: CellStyle;
  selected: CellStyle;
  link: CellStyle;
  tone: Record<EdgeTone, CellStyle>;
  accent(type: NodeType): string;
  /** the type's quiet color: a card's border on the web page, a node out of focus on the minimap */
  quiet(type: NodeType): string;
}

/** No role sets `bg`: the terminal's own background shows through, so the theme must match it. */
export function paletteFor(theme: ThemeName): Palette {
  const t = tokens[theme];
  return {
    text: { fg: t.text },
    muted: { fg: t.textMuted },
    edge: { fg: t.edge },
    faint: { fg: mix(t.edge, t.page) },
    // groupBorder is 2.95:1 on the light page, short of the 3:1 a line needs.
    group: { fg: t.textMuted },
    selected: { fg: t.primary, bold: true },
    link: { fg: t.tints.database.accent, underline: true },
    tone: {
      main: { fg: t.text, bold: true },
      security: { fg: t.tints.security.accent },
      error: { fg: t.tints.failure.accent },
    },
    accent: (type) => (t.tints[type] ?? t.tints.external).accent,
    quiet: (type) => (t.tints[type] ?? t.tints.external).border,
  };
}

function mix(a: string, b: string): string {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  return `#${[0, 1, 2].map((i) => Math.round((channel(a, i) + channel(b, i)) / 2).toString(16).padStart(2, '0')).join('')}`;
}

export const dimmed = (style: CellStyle): CellStyle => ({ ...style, dim: true });
