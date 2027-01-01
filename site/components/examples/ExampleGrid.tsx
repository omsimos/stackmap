'use client';

import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { Bot } from 'lucide-react';
import { DIAGRAM_KINDS, KIND_LABELS, type DiagramKind } from '@stackmap/core';
import { ArrowLink } from '@/components/ui/ArrowLink';
import { useMarker } from '@/components/ui/useMarker';

interface GridItem {
  id: string;
  kind: DiagramKind;
  agent: boolean;
  card: ReactNode;
}

type Kind = DiagramKind | 'all';

// On a static page useSearchParams needs a Suspense boundary, and whatever is inside one renders in the browser
// only: this reads the address on its own so the cards stay server markup.
function KindParam({ onKind }: { onKind: (k: Kind) => void }) {
  const k = useSearchParams().get('kind');
  useEffect(() => onKind(k && (DIAGRAM_KINDS as readonly string[]).includes(k) ? (k as DiagramKind) : 'all'), [k, onKind]);
  return null;
}

/**
 * The gallery's kind filter, agent toggle and cards. The cards are server markup; this only hides the ones that
 * don't match. `?kind=` picks the kind, so the docs can link straight to theirs.
 */
export function ExampleGrid({ items, ledes }: { items: GridItem[]; ledes: Record<DiagramKind, string> }) {
  const [kind, setKind] = useState<Kind>('all');
  const [agent, setAgent] = useState(false);
  const marker = useMarker('[aria-pressed="true"]', kind);

  const pick = (k: Kind) => {
    setKind(k);
    const url = new URL(location.href);
    if (k === 'all') url.searchParams.delete('kind');
    else url.searchParams.set('kind', k);
    history.replaceState(null, '', url);
  };

  const matches = (i: GridItem, k: Kind = kind) => (k === 'all' || i.kind === k) && (!agent || i.agent);
  const count = (k: Kind) => items.filter((i) => matches(i, k)).length;
  const shown = count(kind);
  const label = kind === 'all' ? '' : KIND_LABELS[kind].toLowerCase();
  const sum = kind !== 'all' ? ledes[kind] : `${shown} diagrams${agent ? ' that coding agents wrote.' : ' across seven kinds.'}`;

  return (
    <>
      <Suspense fallback={null}>
        <KindParam onKind={setKind} />
      </Suspense>
      <div className="g-bar">
        <div className="pills g-kinds pnl" role="group" aria-label="Filter by kind">
          <i ref={marker} className="pill-ind" aria-hidden="true" />
          {(['all', ...DIAGRAM_KINDS] as Kind[]).map((k) => (
            <button key={k} type="button" className="pill g-k" aria-pressed={k === kind} data-n={count(k)} onClick={() => pick(k)}>
              {k === 'all' ? 'All' : KIND_LABELS[k]}
              <span className="tnum">{count(k)}</span>
            </button>
          ))}
        </div>
        <button type="button" className="g-ag" aria-pressed={agent} onClick={() => setAgent((a) => !a)}>
          <Bot size={16} strokeWidth={1.75} className="ic" aria-hidden="true" />
          <span>Written by an agent</span>
          <span className="tnum">{items.filter((i) => i.agent).length}</span>
        </button>
      </div>
      <p className="g-sum" aria-live="polite">
        <span>{sum}</span>
        {kind !== 'all' && (
          <ArrowLink className="g-doc" href={`/docs/${kind}`}>
            Read about {label} diagrams
          </ArrowLink>
        )}
      </p>
      {shown === 0 ? (
        <div className="g-empty">
          <p>{kind === 'all' ? 'No examples match.' : `No ${label} example was written by an agent yet.`}</p>
          <button type="button" className="pill-l" onClick={() => setAgent(false)}>
            {kind === 'all' ? 'Show every example' : `Show every ${label} example`}
          </button>
        </div>
      ) : (
        <ul className="g-grid">
          {items.map((i) => (
            <li key={i.id} className="ex-li" hidden={!matches(i)}>
              {i.card}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
