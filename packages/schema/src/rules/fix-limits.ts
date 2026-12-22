import { isLaneKind, type DiagramDraft } from '@stackmap/core';

// What a suggested fix has to respect, so that following it as written clears its finding and brings no new error.

/** The nodes that can't be in a group: a stage of an architecture or dataflow diagram holds only nodes outside one. */
export const stagedNodes = (d: DiagramDraft): ReadonlySet<string> =>
  new Set(isLaneKind(d.kind) || d.kind === 'sequence' ? [] : d.phases?.flatMap((p) => p.nodes ?? []));

/** The lanes a group is tied to: those its members are in, of the lanes there are. None where groups may cross lanes. */
export function lanesOfGroup(d: DiagramDraft, group: string | undefined): string[] {
  if (group === undefined || !isLaneKind(d.kind)) return [];
  const own = new Set(d.nodes.filter((n) => n.group === group).map((n) => n.lane));
  return [...new Set(d.lanes?.map((l) => l.id))].filter((l) => own.has(l));
}
