import { CHANGE_STATUSES, changeOf, foldCase, isRemoved, TYPE_LABELS, type ChangeStatus, type DiagramChanges, type DiagramDraft, type DiagramNode, type NodeType } from '@stackmap/core';
import { reachable, routeBetween, type Graph } from './graph';
import { routeOf, type ExploreState, type Peek } from './state';

export type NodeEmphasis = 'focus' | 'normal' | 'dim';
export interface EdgeEmphasis {
  dim: boolean;
  /** source node type when the edge is part of the selection or trace (Q26), else null */
  tint: NodeType | null;
  /** a comparison: removed, so nothing flows along it */
  gone?: boolean;
}
export interface Emphasis {
  /** anything dimmed or focused */
  active: boolean;
  nodes: Map<string, NodeEmphasis>;
  edges: Map<string, EdgeEmphasis>;
}

const haystack = (n: DiagramNode) => foldCase([n.card.title, n.card.subtitle ?? '', n.id, TYPE_LABELS[n.type], ...(n.card.columns ?? []).map((c) => c.name)].join('\n'));

/** Substring search (no regex), title-prefix matches first, then document order. */
export function searchMatches(draft: DiagramDraft, query: string): DiagramNode[] {
  const q = foldCase(query.trim());
  if (!q) return [];
  const prefix = (n: DiagramNode) => (foldCase(n.card.title).startsWith(q) ? 0 : 1);
  return draft.nodes.filter((n) => haystack(n).includes(q)).sort((a, b) => prefix(a) - prefix(b));
}

/** The explorer state emphasis reads; playback fields (playing, speed) and reveal don't change what's lit. */
type EmphasisInput = Pick<ExploreState, 'peek' | 'view' | 'query' | 'mode' | 'selected' | 'hiddenTypes'>;

export function emphasis(draft: DiagramDraft, graph: Graph, s: EmphasisInput, changes?: DiagramChanges): Emphasis {
  const shown = litBy(draft, graph, s, changes);
  for (const [id, edge] of shown.edges) if (isRemoved(changes?.edges, id)) edge.gone = true;
  return shown;
}

function litBy(draft: DiagramDraft, graph: Graph, s: EmphasisInput, changes: DiagramChanges | undefined): Emphasis {
  if (s.peek) return isChange(s.peek) ? peekAtChange(draft, s.peek, changes) : peekAt(draft, s.peek);
  const view = s.view ? new Set(draft.views?.find((v) => v.id === s.view)?.nodes ?? []) : null;
  const q = s.query?.trim() ? new Set(searchMatches(draft, s.query).map((n) => n.id)) : null;
  const trace = s.mode.kind === 'trace' && s.selected ? reachable(graph, s.selected) : null;
  const shown = routeOf(s.mode);
  // A route with no path still dims everything but its two ends.
  const route = shown ? (routeBetween(graph, shown.from, shown.to) ?? { nodes: new Set([shown.from, shown.to]), edges: new Set<string>() }) : null;
  const ends = shown ? new Set([shown.from, shown.to]) : s.mode.kind === 'pickEnd' ? new Set([s.mode.from]) : null;
  const typeOf = new Map(draft.nodes.map((n) => [n.id, n.type]));
  // A selection on its own keeps its neighbours lit; trace and route widen or replace that.
  const near =
    s.selected && !trace && !route
      ? new Set([s.selected, ...draft.edges.flatMap((e) => (e.from === s.selected ? [e.to] : e.to === s.selected ? [e.from] : []))])
      : null;

  const nodes = new Map<string, NodeEmphasis>();
  for (const n of draft.nodes) {
    const excluded =
      (view && !view.has(n.id)) || s.hiddenTypes.has(n.type) || (q && !q.has(n.id)) || (trace && !trace.nodes.has(n.id)) || (route && !route.nodes.has(n.id)) || (near && !near.has(n.id));
    nodes.set(n.id, n.id === s.selected || ends?.has(n.id) ? 'focus' : excluded ? 'dim' : 'normal');
  }

  const edges = new Map<string, EdgeEmphasis>();
  for (const e of draft.edges) {
    const lit = route ? route.edges.has(e.id) : !!s.selected && (trace ? trace.edges.has(e.id) : e.from === s.selected || e.to === s.selected);
    const endDim = nodes.get(e.from) === 'dim' || nodes.get(e.to) === 'dim';
    edges.set(e.id, { dim: !lit && (endDim || !!trace || !!route || !!near), tint: lit ? (typeOf.get(e.from) ?? null) : null });
  }

  const active = !!s.selected || !!route || [...nodes.values()].some((v) => v !== 'normal');
  return { active, nodes, edges };
}

const isChange = (peek: Peek): peek is ChangeStatus => (CHANGE_STATUSES as readonly string[]).includes(peek);

/** Only what came out that way is lit, connections between unchanged cards included. */
function peekAtChange(draft: DiagramDraft, status: ChangeStatus, changes: DiagramChanges | undefined): Emphasis {
  return {
    active: true,
    nodes: new Map(draft.nodes.map((n) => [n.id, changeOf(changes?.nodes, n.id)?.status === status ? 'normal' : 'dim'])),
    edges: new Map(draft.edges.map((e) => [e.id, { dim: changeOf(changes?.edges, e.id)?.status !== status, tint: null }])),
  };
}

/** Only `type` lit: a legend row under the pointer, shown over whatever else is on. */
function peekAt(draft: DiagramDraft, type: NodeType): Emphasis {
  const nodes = new Map<string, NodeEmphasis>(draft.nodes.map((n) => [n.id, n.type === type ? 'normal' : 'dim']));
  const edges = new Map<string, EdgeEmphasis>(
    draft.edges.map((e) => [e.id, { dim: nodes.get(e.from) !== 'normal' || nodes.get(e.to) !== 'normal', tint: null }]),
  );
  return { active: true, nodes, edges };
}
