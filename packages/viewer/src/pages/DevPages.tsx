import type { LaidOutDiagram } from '@stackmap/core';
import { ViewerShell } from '../chrome/ViewerShell';
import { commerceApiLayout } from '../samples/commerce-api.layout';
import { comparisonLayouts } from '../samples/comparisons.layout';
import { galleryLayouts } from '../samples/gallery.layout';
import { groupedPlatformLayout } from '../samples/grouped-platform.layout';
import type { useTheme } from '../theme/theme';
import { GalleryPage } from './GalleryPage';

/** Dev server only: samples and the card gallery. The built template renders only embedded data. */
export default function DevPages({ theme, toggle }: ReturnType<typeof useTheme>) {
  const page = new URLSearchParams(location.search).get('page');
  if (page === 'gallery') return <GalleryPage theme={theme} onToggleTheme={toggle} />;
  const samples: Record<string, LaidOutDiagram> = { ...galleryLayouts, ...comparisonLayouts, grouped: groupedPlatformLayout };
  const diagram = samples[page ?? ''] ?? commerceApiLayout;
  return <ViewerShell diagram={diagram} theme={theme} onToggleTheme={toggle} />;
}
