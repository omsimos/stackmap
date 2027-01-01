import { compareDiagrams, type LaidOutDiagram } from '@stackmap/core';
import { COMPARISONS } from '@stackmap/core/comparisons';
import { layoutComparison } from '@stackmap/layout';

export const comparisonLayouts: Record<string, LaidOutDiagram> = Object.fromEntries(
  await Promise.all(Object.entries(COMPARISONS).map(async ([name, [before, after]]) => [name, await layoutComparison(compareDiagrams(before, after))] as const)),
);
