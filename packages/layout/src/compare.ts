import { changeOf, markedLabel, type Comparison, type LaidOutDiagram } from '@stackmap/core';
import { layoutDiagram } from './index';

/** Both versions laid out as one diagram. Each connection that changed gets room for its mark, label or no label. */
export async function layoutComparison({ draft, changes }: Comparison): Promise<LaidOutDiagram> {
  const edges = draft.edges.map((e) => ({ ...e, label: markedLabel(e.label, changeOf(changes.edges, e.id)) }));
  return { ...(await layoutDiagram({ ...draft, edges }, changes.relations)), draft, changes };
}
