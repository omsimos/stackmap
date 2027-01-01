import { SPAN, type DiagramNode } from '@stackmap/core';
import { NodeCard } from '../card/NodeCard';
import { SpanRow } from '../card/SpanRow';
import { StepCard } from '../card/StepCard';
import { TableCard } from '../card/TableCard';
import type { ThemeChoice } from '../theme/theme';
import { boundaryNodes, compactBoundaryNodes, spanBoundaryNodes, tableBoundaryNodes } from './boundary-nodes';
import { COMPACT_SECTIONS, GALLERY_SECTIONS, TABLE_SECTIONS } from './gallery-nodes';

// Boundary cards back the card-fit browser test (dev server only); they would ship the metrics table.
const sections = import.meta.env.DEV ? [...GALLERY_SECTIONS, ['Boundary', boundaryNodes()] as const] : GALLERY_SECTIONS;
const compactSections = import.meta.env.DEV ? [...COMPACT_SECTIONS, ['Compact boundary', compactBoundaryNodes()] as const] : COMPACT_SECTIONS;
const tableSections = import.meta.env.DEV ? [...TABLE_SECTIONS, ['Table boundary', tableBoundaryNodes()] as const] : TABLE_SECTIONS;
const spans = import.meta.env.DEV ? spanBoundaryNodes() : [];

export function GalleryPage({ theme, onToggleTheme }: { theme: ThemeChoice; onToggleTheme: () => void }) {
  return (
    <div className="min-h-full bg-page px-10 py-8 font-sans text-fg">
      <header className="mb-8 flex items-center justify-between">
        <h1 className="text-[28px] font-semibold tracking-tight">Card gallery</h1>
        <button
          type="button"
          onClick={onToggleTheme}
          className="rounded-full bg-primary px-4 py-2 text-[14px] font-medium text-primary-fg"
        >
          {theme === 'dark' ? 'Light' : 'Dark'} theme
        </button>
      </header>
      {sections.map(([label, nodes]) => (
        <section key={label} className="mb-10">
          <h2 className="mb-4 text-[13px] font-semibold text-fg">{label}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,280px)] items-start gap-6">
            {nodes.map((n: DiagramNode) => (
              <NodeCard key={n.id} node={n} />
            ))}
          </div>
        </section>
      ))}
      {tableSections.map(([label, nodes]) => (
        <section key={label} className="mb-10">
          <h2 className="mb-4 text-[13px] font-semibold text-fg">{label}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,320px)] items-start gap-6">
            {nodes.map((n: DiagramNode) => (
              <TableCard key={n.id} node={n} />
            ))}
          </div>
        </section>
      ))}
      {compactSections.map(([label, nodes]) => (
        <section key={label} className="mb-10">
          <h2 className="mb-4 text-[13px] font-semibold text-fg">{label}</h2>
          <div className="grid grid-cols-[repeat(auto-fill,176px)] items-start gap-6">
            {nodes.map((n: DiagramNode) => (
              <StepCard key={n.id} node={n} final={n.type === 'success' || n.type === 'failure'} />
            ))}
          </div>
        </section>
      ))}
      {spans.map((n) => (
        <SpanRow key={n.id} node={n} row={{ x: 0, y: 0, width: 600, height: SPAN.height }} span={{ depth: 0, bar: { x: 260, y: 11, width: 90, height: 18 }, label: 358 }} />
      ))}
    </div>
  );
}
