import { tokens, type EdgeTone, type NodeType, type ThemeName } from '@stackmap/core';

export interface CellStyle { fg?: string; bg?: string; bold?: boolean; dim?: boolean; underline?: boolean; link?: string }
export interface Palette {
  text: CellStyle;
  muted: CellStyle;
  edge: CellStyle;
  group: CellStyle;
  selected: CellStyle;
  link: CellStyle;
  tone: Record<EdgeTone, CellStyle>;
  accent(type: NodeType): string;
}

/** No role sets `bg`: the terminal's own background shows through, so the theme must match it. */
export function paletteFor(theme: ThemeName): Palette {
  const t = tokens[theme];
  return {
    text: { fg: t.text },
    muted: { fg: t.textMuted },
    edge: { fg: t.edge },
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
  };
}

export const dimmed = (style: CellStyle): CellStyle => ({ ...style, dim: true });
