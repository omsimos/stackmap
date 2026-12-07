import type { DiagramDraft } from '@stackmap/core';

/** OSC 52: sets the clipboard when it reaches a terminal raw. */
export const OSC52 = '\x1b]52;c;aGk=\x07';
/** OSC52 as the terminal view must draw it: each control as U+FFFD. */
export const OSC52_SHOWN = '�]52;c;aGk=�';
export const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** The draft with `mark` in front of its first node title, edge label and group label, and in a note. */
export function hostile(draft: DiagramDraft, mark = OSC52): DiagramDraft {
  const [node, ...nodes] = draft.nodes;
  const [edge, ...edges] = draft.edges;
  const [group, ...groups] = draft.groups ?? [];
  return {
    ...draft,
    nodes: [{ ...node!, card: { ...node!.card, title: `${mark}${node!.card.title}` } }, ...nodes],
    edges: [{ ...edge!, label: `${mark}${edge!.label ?? 'call'}` }, ...edges],
    ...(group ? { groups: [{ ...group, label: `${mark}${group.label}` }, ...groups] } : {}),
    notes: [{ title: `${mark}Note`, items: [`${mark}item`] }],
  };
}
