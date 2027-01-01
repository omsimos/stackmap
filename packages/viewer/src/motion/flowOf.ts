import { CARD_RADIUS } from '@stackmap/core';
import { routeBetween, type Graph } from '../explore/graph';
import type { Emphasis } from '../explore/emphasis';
import { routeOf, type ExploreState } from '../explore/state';
import { EDGE_RADIUS, type Scene } from '../canvas/scene';
import { SPAN_BAR_RADIUS } from '../card/SpanRow';
import { hopFlow, hopRanks, NO_FLOW, roundedPolyline, waveFlow, type Flow, type FlowEdge } from './flow';

// Read from the scene alone, while a flow is rebuilt for every change of emphasis (a selection, a search keystroke).
const built = new WeakMap<Scene, Map<string, FlowEdge>>();

/** What a pulse needs from the scene: its drawn route, its tint, and what lights up when it lands. */
function flowEdges(scene: Scene): Map<string, FlowEdge> {
  let edges = built.get(scene);
  if (!edges) built.set(scene, (edges = buildFlowEdges(scene)));
  return edges;
}

function buildFlowEdges(scene: Scene): Map<string, FlowEdge> {
  const cards = new Map(scene.cards.map((c) => [c.node.id, c]));
  return new Map(
    scene.edges.map((e) => {
      const end = e.points.at(-1)!;
      // A sequence lands on the activation bar the message opens or feeds (the innermost), else on the lifeline.
      const bar = scene.activations
        .filter((a) => a.node === e.to && end.y >= a.rect.y - 2 && end.y <= a.rect.y + a.rect.height + 2)
        .sort((a, b) => b.depth - a.depth)[0];
      const target = cards.get(e.to)!;
      const glow = scene.kind !== 'sequence' ? { rect: target.span?.bar ?? target.rect, radius: target.span ? SPAN_BAR_RADIUS : CARD_RADIUS[scene.variant], tint: target.node.type } : bar ? { rect: bar.rect, radius: 2, tint: bar.type } : null;
      const tint = e.tone === 'error' ? 'failure' : cards.get(e.from)!.node.type;
      return [e.id, { id: e.id, from: e.from, to: e.to, kind: e.kind, tint, path: roundedPolyline(e.points, EDGE_RADIUS), glow }];
    }),
  );
}

/** Whether flowOf has anything to play: a route's or selection's lit connections, otherwise any edge left undimmed. */
export function hasFlow(state: Pick<ExploreState, 'mode' | 'selected'>, em: Emphasis): boolean {
  const edges = [...em.edges.values()].filter((e) => !e.gone);
  return routeOf(state.mode) || state.selected ? edges.some((e) => e.tint) : edges.some((e) => !e.dim);
}

/**
 * The flow that plays is whatever the explorer is showing: a route runs hop by hop from its start, a selection
 * (traced or not) runs through its lit connections, and otherwise everything not dimmed (by a view, the lens or
 * a search) plays: a wave in reading order (a waterfall's spans as they start), or a sequence's messages replayed one after another.
 */
export function flowOf(scene: Scene, graph: Graph, state: Pick<ExploreState, 'mode' | 'selected'>, em: Emphasis): Flow {
  const edges = flowEdges(scene);
  const pick = (ids: string[]) => ids.map((id) => edges.get(id)!);
  const live = scene.edges.filter((e) => !em.edges.get(e.id)?.gone);
  const lit = live.filter((e) => em.edges.get(e.id)?.tint).map((e) => e.id);
  const serial = graph.timed;
  const ends = routeOf(state.mode);
  if (ends) {
    const route = routeBetween(graph, ends.from, ends.to);
    if (!route) return NO_FLOW;
    // A reversed route's `from` is already the end it really runs from.
    return hopFlow(pick(lit), hopRanks(graph, new Set(lit), { start: route.from, fallback: route.from }), { serial });
  }
  if (state.selected) return hopFlow(pick(lit), hopRanks(graph, new Set(lit), { fallback: state.selected }), { serial });
  const shown = live.filter((e) => !em.edges.get(e.id)?.dim).map((e) => e.id);
  if (serial) return hopFlow(pick(shown), hopRanks(graph, new Set(shown), { fallback: '' }), { serial });
  const cards = new Map(scene.cards.map((c) => [c.node.id, c]));
  const at = (e: FlowEdge) => {
    // A waterfall plays in time: each pulse as the span it starts begins.
    const began = cards.get(e.to)!.span?.bar.x;
    const { x, y } = cards.get(e.from)!.rect;
    return began ?? (scene.direction === 'RIGHT' ? x : y);
  };
  return waveFlow(pick(shown).map((e) => ({ ...e, at: at(e) })));
}
