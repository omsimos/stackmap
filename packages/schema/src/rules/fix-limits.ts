import { hasGroups, isLaneKind, type DiagramDraft, type DiagramEdge } from '@stackmap/core';

// What a suggested fix has to respect, so that following it as written clears its finding and brings no new error.

/** What a phase lists in a diagram of this kind. */
export const phaseLists = (d: DiagramDraft) => (d.kind === 'sequence' ? 'edges' : 'nodes');

/** Edges with their position for an id, to tell apart two that still share one. */
export const numbered = (edges: DiagramEdge[]) => edges.map((e, i) => ({ ...e, id: String(i) }));

/** Each message's row. Of two with one id the first counts, as it is the one that keeps the id. */
const rowsById = (d: DiagramDraft) => new Map(d.edges.map((e, i) => [e.id, i] as const).reverse());

/** The rows each phase of a sequence spans, first to last message; phases without a known message span none. */
export function timeBands(d: DiagramDraft): { i: number; id: string; first: number; last: number }[] {
  const row = rowsById(d);
  return (d.phases ?? []).flatMap((p, i) => {
    const rows = (p.edges ?? []).flatMap((id) => row.get(id) ?? []);
    return rows.length ? [{ i, id: p.id, first: Math.min(...rows), last: Math.max(...rows) }] : [];
  });
}

/** The ids phase `i` could list as well: in no phase yet, and where a phase of this kind can hold them. */
export function phaseCanTake(d: DiagramDraft, i: number): string[] {
  const key = phaseLists(d);
  const listed = new Set(d.phases!.flatMap((p) => p[key] ?? []));
  const free = d[key].map((x) => x.id).filter((id) => !listed.has(id));
  if (isLaneKind(d.kind)) return free;
  if (key === 'nodes') {
    const grouped = new Set(d.nodes.filter((n) => n.group !== undefined).map((n) => n.id));
    return free.filter((id) => !grouped.has(id));
  }
  const bands = timeBands(d);
  const from = Math.max(-1, ...bands.filter((b) => b.i < i).map((b) => b.last));
  const until = Math.min(d.edges.length, ...bands.filter((b) => b.i > i).map((b) => b.first));
  const row = rowsById(d);
  return free.filter((id) => row.get(id)! > from && row.get(id)! < until);
}

/** The nodes that can't be in a group: a stage of an architecture or dataflow diagram holds only nodes outside one. */
export const stagedNodes = (d: DiagramDraft): ReadonlySet<string> =>
  new Set(isLaneKind(d.kind) || !hasGroups(d.kind) || d.kind === 'database' ? [] : d.phases?.flatMap((p) => p.nodes ?? []));

/** The lanes a group is tied to: those its members are in, of the lanes there are. None where groups may cross lanes. */
export function lanesOfGroup(d: DiagramDraft, group: string | undefined): string[] {
  if (group === undefined || !isLaneKind(d.kind)) return [];
  const own = new Set(d.nodes.filter((n) => n.group === group).map((n) => n.lane));
  return [...new Set(d.lanes?.map((l) => l.id))].filter((l) => own.has(l));
}

/** What has to go along with a node or an edge: the entries that name it, and a phase or view that lists nothing else. */
export function goesWith(d: DiagramDraft, key: 'nodes' | 'edges', id: string): string {
  if (d[key].filter((x) => x.id === id).length > 1) return '';
  const phases = (d.phases ?? []).map((p) => ({ name: `phase "${p.id}"`, ids: p[key] ?? [], needed: key === phaseLists(d) }));
  const views = key === 'nodes' ? (d.views ?? []).map((v) => ({ name: `view "${v.id}"`, ids: v.nodes, needed: true })) : [];
  return [...phases, ...views]
    .filter((list) => list.ids.includes(id))
    .map(({ name, ids, needed }) => (needed && ids.every((x) => x === id) ? ` and ${name}, which lists nothing else` : ` and "${id}" from ${name}`))
    .join('');
}
