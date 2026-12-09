import { tokens, type EdgeTone, type NodeType, type ThemeName } from '@stackmap/core';

export interface CellStyle { fg?: string; bg?: string; bold?: boolean; dim?: boolean; underline?: boolean; link?: string }
/**
 * Backgrounds, as `#rrggbb`: the map sits on `page`, the bars and inspector on `raised`, help and results on
 * `overlay`, the picked result on `highlight`, and the open view's tab on `pill` in `onPill`.
 */
export interface Surfaces {
  page: string;
  raised: string;
  overlay: string;
  highlight: string;
  group: string;
  rule: string;
  grid: string;
  pill: string;
  onPill: string;
}
export interface CardColors { fill: string; tile: string; border: string; accent: string }
export interface Palette {
  surface: Surfaces;
  /** a card's colors, as the web viewer's card has them; its border sits between its accent and fill */
  card(type: NodeType): CardColors;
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

/** No role sets `bg`: `--print` draws on the terminal's own background, and the view paints `surface` under them. */
export function paletteFor(theme: ThemeName): Palette {
  const t = tokens[theme];
  const tint = (type: NodeType) => t.tints[type] ?? t.tints.external;
  return {
    surface: {
      page: t.page,
      raised: t.panel,
      overlay: mix(t.panel, t.text, 0.08),
      highlight: mix(t.panel, t.text, 0.12),
      group: t.groupFill,
      rule: t.panelBorder,
      grid: t.grid,
      pill: t.primary,
      onPill: t.primaryText,
    },
    card: (type) => {
      const { fill, tile, accent } = tint(type);
      return { fill, tile, accent, border: mix(accent, fill, 0.55) };
    },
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
    accent: (type) => tint(type).accent,
    quiet: (type) => tint(type).border,
  };
}

/** `a` moved `amount` of the way to `b`. */
export function mix(a: string, b: string, amount = 0.5): string {
  const channel = (hex: string, i: number) => Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16);
  const blend = (i: number) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * amount);
  return `#${[0, 1, 2].map((i) => blend(i).toString(16).padStart(2, '0')).join('')}`;
}

export const dimmed = (style: CellStyle): CellStyle => ({ ...style, dim: true });
