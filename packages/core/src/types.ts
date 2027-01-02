import type { DiagramChanges } from './compare';

/** Components: every kind except lifecycle and database. */
export const INFRA_TYPES = [
  'client',
  'service',
  'gateway',
  'database',
  'cache',
  'queue',
  'storage',
  'external',
  'security',
] as const;
export type InfraType = (typeof INFRA_TYPES)[number];

/** Lifecycle states. */
export const STATE_TYPES = ['start', 'active', 'waiting', 'decision', 'success', 'failure', 'neutral'] as const;
export type StateType = (typeof STATE_TYPES)[number];

/** What a table is for, in a database diagram. */
export const TABLE_TYPES = ['table', 'join', 'lookup', 'view'] as const;
export type TableType = (typeof TABLE_TYPES)[number];

export const NODE_TYPES = [...INFRA_TYPES, ...STATE_TYPES, ...TABLE_TYPES] as const;
export type NodeType = (typeof NODE_TYPES)[number];

export const DIAGRAM_KINDS = ['architecture', 'dataflow', 'workflow', 'lifecycle', 'sequence', 'database', 'waterfall'] as const;
export type DiagramKind = (typeof DIAGRAM_KINDS)[number];

/** Kinds drawn as swimlanes: nodes sit in `lanes`, columns follow the flow. */
const LANE_KINDS = ['workflow', 'lifecycle'] as const;
/** Kinds whose nodes render as compact step/state/participant cards. */
export const COMPACT_KINDS = ['workflow', 'lifecycle', 'sequence'] as const;
export const isLaneKind = (k: DiagramKind): k is (typeof LANE_KINDS)[number] => (LANE_KINDS as readonly string[]).includes(k);
export const isCompactKind = (k: DiagramKind): k is (typeof COMPACT_KINDS)[number] => (COMPACT_KINDS as readonly string[]).includes(k);
/** Whether the diagram's nodes render as compact cards: always in compact kinds, on request (`density`) elsewhere. */
export const usesCompactCards = (d: { kind: DiagramKind; density?: 'compact' }) => isCompactKind(d.kind) || d.density === 'compact';

/** Whether nodes can sit in frames: participants stand side by side, and spans are inside the span that started them. */
export const hasGroups = (k: DiagramKind) => k !== 'sequence' && k !== 'waterfall';

/** Which way a diagram flows: only architecture and dataflow diagrams choose, a waterfall's rows run down, the rest left to right. */
export const flowDirection = (d: { kind: DiagramKind; direction?: Direction }): Direction => ((d.kind === 'architecture' || d.kind === 'dataflow') && d.direction) || (d.kind === 'waterfall' ? 'DOWN' : 'RIGHT');

export type FooterIcon = 'region' | 'secure' | 'members';

export interface CardRow {
  label: string;
  value: string;
  mono?: boolean;
}

export interface CardStat {
  value: string;
  label: string;
}

export interface FooterItem {
  text: string;
  icon?: FooterIcon;
}

export interface TableColumn {
  name: string;
  /** as the database names it, e.g. "timestamptz" */
  type?: string;
  pk?: boolean;
  fk?: boolean;
  unique?: boolean;
  nullable?: boolean;
}

export interface CardData {
  title: string;
  subtitle?: string;
  /** one of BRAND_SLUGS, e.g. "postgresql" */
  brand?: string;
  rows?: CardRow[];
  /** database only */
  columns?: TableColumn[];
  stats?: CardStat[];
  /** only rendered when stats are present */
  statsNote?: string;
  footer?: { left?: FooterItem; right?: FooterItem };
  cta?: { label: string; href?: string };
  /** compact cards and spans only: a short pill such as "human gate" */
  tag?: string;
}

/** Where in the codebase a node comes from; shown in the inspector, never on the card. */
export interface Evidence {
  /** repo-relative path */
  file: string;
  line?: number;
  note?: string;
}

export interface DiagramNode {
  id: string;
  type: NodeType;
  group?: string;
  /** workflow and lifecycle: the lane the node sits in */
  lane?: string;
  /** waterfall: when the span starts, from the start of the whole, and how long it runs; in the diagram's `unit` */
  start?: number;
  duration?: number;
  card: CardData;
  evidence?: Evidence[];
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  label?: string;
  /** async renders dashed; return (a reply, a roll back) renders dotted and muted */
  kind?: EdgeKind;
  /** main = the happy path; security and error borrow those tints */
  tone?: EdgeTone;
  /** database: the columns a relation joins, by name */
  fromColumn?: string;
  toColumn?: string;
  /** database: derived from the columns when left out (see `relationOf`) */
  cardinality?: Cardinality;
}

export const CARDINALITIES = ['many-to-one', 'one-to-one', 'one-to-many', 'many-to-many'] as const;
export type Cardinality = (typeof CARDINALITIES)[number];
export type EdgeKind = 'sync' | 'async' | 'return';
export type EdgeTone = 'main' | 'security' | 'error';

export interface DiagramGroup {
  id: string;
  label: string;
  parent?: string;
  /** a trust boundary: outline in the security tint */
  tone?: 'security';
}

export interface DiagramLane {
  id: string;
  label: string;
  /** failure and recovery paths */
  tone?: 'exception';
}

/**
 * Ordered stages. Lane kinds: a header over the columns `nodes` occupy. Architecture and dataflow: a band around
 * `nodes`, in flow order. Sequence: a time band around the messages `edges`.
 */
export interface DiagramPhase {
  id: string;
  label: string;
  nodes?: string[];
  edges?: string[];
}

/** A takeaway about the diagram, listed in the inspector. */
export interface DiagramNote {
  title: string;
  items: string[];
}

export interface DiagramView {
  id: string;
  label: string;
  caption?: string;
  nodes: string[];
}

export type Direction = 'RIGHT' | 'DOWN';

export const TIME_UNITS = ['us', 'ms', 's', 'min', 'h', 'd'] as const;
export type TimeUnit = (typeof TIME_UNITS)[number];

export interface DiagramDraft {
  kind: DiagramKind;
  /** waterfall: what `start` and `duration` are in; milliseconds when left out */
  unit?: TimeUnit;
  /** architecture, dataflow and database: compact cards (title, subtitle, brand, tag) for wide or summary diagrams */
  density?: 'compact';
  title: string;
  subtitle?: string;
  /** its figures are examples, not measurements: the viewer says so */
  illustrative?: boolean;
  direction?: Direction;
  /** base URL evidence files are linked under, e.g. "https://github.com/acme/shop/blob/main" */
  source?: { url: string };
  groups?: DiagramGroup[];
  lanes?: DiagramLane[];
  phases?: DiagramPhase[];
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  views?: DiagramView[];
  notes?: DiagramNote[];
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Absolute coordinates, produced by @stackmap/layout. */
export interface LaidOutDiagram {
  draft: DiagramDraft;
  nodes: Record<string, Rect>;
  groups: Record<string, Rect>;
  edges: Record<string, Point[]>;
  bounds: { width: number; height: number };
  /** lane kinds: full-width lane bands */
  lanes?: Record<string, Rect>;
  /** lane kinds: header bands; sequence: time bands */
  phases?: Record<string, Rect>;
  /** where an edge's label sits, when the layout places it (else the route's midpoint) */
  labels?: Record<string, Point>;
  sequence?: SequenceLayout;
  waterfall?: WaterfallLayout;
  /** set on a comparison: `draft` is then both versions in one (see `compareDiagrams`) */
  changes?: DiagramChanges;
}

export interface SequenceLayout {
  /** per participant: the lifeline's x and vertical extent */
  lifelines: Record<string, { x: number; top: number; bottom: number }>;
  /** activation bars; depth > 0 is nested (self-calls) */
  activations: { participant: string; rect: Rect; depth: number }[];
}

export interface WaterfallLayout {
  /** its marks, each a line from `top` to `bottom` under a label */
  axis: { top: number; bottom: number; ticks: { x: number; label: string }[] };
  spans: Record<string, SpanLayout>;
}

export interface SpanLayout {
  depth: number;
  /** when it runs */
  bar: Rect;
  /** when it ran in the earlier version of a comparison */
  was?: Rect;
  /** the x its time and tag are written from */
  label: number;
}
