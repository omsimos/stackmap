import type { LaidOutDiagram } from '@stackmap/core';
import { GALLERY } from '@stackmap/core/gallery';
import { layoutDiagram } from '@stackmap/layout';

export const galleryLayouts: Record<string, LaidOutDiagram> = Object.fromEntries(
  await Promise.all(Object.entries(GALLERY).map(async ([name, draft]) => [name, await layoutDiagram(draft)] as const)),
);
