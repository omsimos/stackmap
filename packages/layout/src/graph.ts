import { isLaneKind, LARGE_DIAGRAM, type DiagramDraft } from '@stackmap/core';

/** Past LARGE_DIAGRAM nodes, or this many edges, a layout takes ELK's cheaper settings and isn't redone, to fix an edge
 * against the flow or make room for labels: each ELK run grows roughly with the square of the graph, and a diagram
 * that size is read zoomed in anyway. */
const LARGE_EDGES = 3 * LARGE_DIAGRAM;
/**
 * A diagram the layout treats as large: the CLI says so before laying one out, since it can still take a while.
 * Never a lane or sequence kind: those have their own layouts, which take a second at their largest.
 */
export const isLarge = (draft: DiagramDraft) =>
  !isLaneKind(draft.kind) && draft.kind !== 'sequence' && (draft.nodes.length > LARGE_DIAGRAM || draft.edges.length > LARGE_EDGES);

/**
 * ELK's cheaper settings for a large diagram. Keeping draft order costs ELK more than everything else together (60s
 * against 2s for 200 flat nodes), and so do its extra crossing sweeps; a diagram that size is read zoomed in.
 */
export const LARGE_LAYOUT: Record<string, string> = {
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.layered.considerModelOrder.strategy': 'NONE',
  'elk.layered.thoroughness': '1',
};

/**
 * Edges laid out against their drawn direction: every reply (`return`), then whatever still closes a cycle, found by
 * a depth-first walk from the entry points in draft order. ELK would otherwise break cycles itself and may pick the
 * entry call, pushing the caller below what it calls and sending that call round the whole diagram.
 */
export function reversedEdges(draft: DiagramDraft): Set<string> {
  const reversed = new Set(draft.edges.filter((e) => e.kind === 'return').map((e) => e.id));
  const out = new Map<string, { id: string; to: string }[]>(draft.nodes.map((n) => [n.id, []]));
  const fed = new Set<string>();
  for (const e of draft.edges) {
    if (e.from === e.to) continue;
    const [a, b] = reversed.has(e.id) ? [e.to, e.from] : [e.from, e.to];
    out.get(a)?.push({ id: e.id, to: b });
    fed.add(b);
  }
  const state = new Map<string, 'open' | 'done'>();
  const visit = (start: string) => {
    const stack: { id: string; next: number }[] = [{ id: start, next: 0 }];
    state.set(start, 'open');
    while (stack.length) {
      const top = stack.at(-1)!;
      const edge = out.get(top.id)![top.next++];
      if (!edge) {
        state.set(top.id, 'done');
        stack.pop();
      } else if (state.get(edge.to) === 'open') {
        // Points back at a node on the current path: flipping it (twice for a reply) keeps the flow acyclic.
        if (reversed.has(edge.id)) reversed.delete(edge.id);
        else reversed.add(edge.id);
      } else if (!state.has(edge.to)) {
        state.set(edge.to, 'open');
        stack.push({ id: edge.to, next: 0 });
      }
    }
  };
  for (const n of draft.nodes) if (!fed.has(n.id) && !state.has(n.id)) visit(n.id);
  for (const n of draft.nodes) if (!state.has(n.id)) visit(n.id);
  return reversed;
}

/** Partition per node: its phase, or for an unphased node the phase of its first placed predecessor (else 0). */
export function stagePartitions(draft: DiagramDraft): Map<string, number> {
  const part = new Map<string, number>();
  draft.phases!.forEach((p, i) => p.nodes?.forEach((n) => part.has(n) || part.set(n, i)));
  for (let pass = 0; pass < draft.nodes.length; pass++) {
    let changed = false;
    for (const e of draft.edges) {
      if (part.has(e.from) && !part.has(e.to)) {
        part.set(e.to, part.get(e.from)!);
        changed = true;
      }
    }
    if (!changed) break;
  }
  // Partitions only order the top level; grouped nodes are left to the group's own layout. (ELK ignores a partition
  // set on a group or inside one, so a group can't be held to a stage.)
  const grouped = new Set(draft.nodes.filter((n) => n.group !== undefined).map((n) => n.id));
  for (const n of draft.nodes) if (!part.has(n.id)) part.set(n.id, 0);
  for (const id of grouped) part.delete(id);
  return part;
}
