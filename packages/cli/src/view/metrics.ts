import { truncate, widthOf } from 'tui';
import type { TextMetrics } from '@stackmap/layout';

// Wrapped so a caller's extra arguments (a map index) never reach tui's optional ambiguousWidth and ellipsis.
export const tuiMetrics: TextMetrics = {
  width: (text) => widthOf(text),
  truncate: (text, columns) => truncate(text, columns),
};
