'use client';

import type { ReactNode } from 'react';
import { MousePointerClick, PanelsTopLeft, Play, Route, Search, Waypoints } from 'lucide-react';
import { KIND_LABELS, type LaidOutDiagram } from '@stackmap/core';
import type { StaticDiagram } from '@/lib/data/static-html';
import { EmbeddedViewer } from '@/components/viewer/EmbeddedViewer';
import { useTry, type Try } from '@/components/viewer/useTry';

const TRIES: { id: Try; label: string; key?: string; icon: ReactNode; desc: string }[] = [
  { id: 'select', label: 'Select', key: 'Click', icon: <MousePointerClick size={16} strokeWidth={1.75} />, desc: 'Select a card to light its connections and see its details and the file and line behind it.' },
  { id: 'trace', label: 'Trace', key: 'T', icon: <Route size={16} strokeWidth={1.75} />, desc: 'Keep a node’s upstream and downstream. Everything else dims; nothing moves.' },
  { id: 'route', label: 'Route', key: 'R', icon: <Waypoints size={16} strokeWidth={1.75} />, desc: 'Pick two nodes and every path between them lights up, hop by hop.' },
  { id: 'find', label: 'Find', key: '/', icon: <Search size={16} strokeWidth={1.75} />, desc: 'Search titles, ids and types. The lens dims the types you don’t need.' },
  { id: 'views', label: 'Views', icon: <PanelsTopLeft size={16} strokeWidth={1.75} />, desc: 'Tabs your agent defines, like Checkout path. Present steps through them full screen.' },
  { id: 'play', label: 'Play', key: 'P', icon: <Play size={16} strokeWidth={1.75} />, desc: 'Pulses travel whatever you’re looking at: the diagram, a view, a trace or a route.' },
];
const IDLE = 'This is the real viewer, cut down to one diagram. Every control works.';

/** Each button puts the real viewer in one state; the modes are exclusive, and Play runs over any of them. */
function TryBar() {
  const { on, go, shown } = useTry();
  return (
    <div className="try" data-rise="" style={{ ['--d' as string]: '320ms' }}>
      <div className="pills pnl" role="group" aria-label="Try the viewer">
        {TRIES.map((t) => (
          <button key={t.id} type="button" className="pill try-b" aria-pressed={on(t.id)} onClick={() => go(t.id)}>
            <span aria-hidden="true">{t.icon}</span>
            <span>{t.label}</span>
            {t.key && (
              <span className="kbd" aria-hidden="true">
                {t.key}
              </span>
            )}
          </button>
        ))}
      </div>
      <p className="try-d" aria-live="polite">
        {shown ? TRIES.find((t) => t.id === shown)!.desc : IDLE}
      </p>
    </div>
  );
}

export function HeroDemo({ diagram, still }: { diagram: LaidOutDiagram; still: StaticDiagram }) {
  return (
    <EmbeddedViewer diagram={diagram} still={still} crumb={`stackmap › ${KIND_LABELS[diagram.draft.kind]}`}>
      <TryBar />
    </EmbeddedViewer>
  );
}
