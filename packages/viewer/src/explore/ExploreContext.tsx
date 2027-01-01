import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { isRemoved, type DiagramChanges, type DiagramDraft } from '@stackmap/core';
import { emphasis, type Emphasis } from './emphasis';
import { buildGraph, type Graph } from './graph';
import { createInFlight, InFlightProvider } from '../motion/inFlight';
import { explore, formatHash, INITIAL, parseHash, type ExploreAction, type ExploreState, type Known } from './state';

export interface Explore {
  draft: DiagramDraft;
  /** set when the diagram is a comparison of two versions */
  changes?: DiagramChanges;
  state: ExploreState;
  dispatch: Dispatch<ExploreAction>;
  /** what trace, route and flow follow: the diagram as it is now, without what a comparison shows as removed */
  graph: Graph;
  emphasis: Emphasis;
}

const ExploreContext = createContext<Explore | null>(null);
// `dispatch` never changes; cards read it from here so explorer state changes don't re-render them all.
const DispatchContext = createContext<Dispatch<ExploreAction> | null>(null);
/** For scenes drawn without an explorer (StaticScene): cards dispatch into this instead. */
export const DispatchProvider = DispatchContext.Provider;

export function useExploreDispatch(): Dispatch<ExploreAction> {
  const d = useContext(DispatchContext);
  if (!d) throw new Error('useExploreDispatch must be used inside ExploreProvider');
  return d;
}

export function useExplore(): Explore {
  const ctx = useContext(ExploreContext);
  if (!ctx) throw new Error('useExplore must be used inside ExploreProvider');
  return ctx;
}

const knownOf = (d: DiagramDraft): Known => ({
  nodes: new Set(d.nodes.map((n) => n.id)),
  views: new Set((d.views ?? []).map((v) => v.id)),
  types: new Set(d.nodes.map((n) => n.type)),
});

export function ExploreProvider({
  draft,
  changes,
  syncHash = true,
  children,
}: {
  draft: DiagramDraft;
  changes?: DiagramChanges;
  /** false when the viewer is one part of someone else's page: the URL is that page's, not a deep link */
  syncHash?: boolean;
  children: ReactNode;
}) {
  const known = useMemo(() => knownOf(draft), [draft]);
  const [state, dispatch] = useReducer(explore, undefined, () => (syncHash ? parseHash(location.hash, known) : INITIAL));
  const graph = useMemo(() => {
    const live = draft.edges.filter((e) => !isRemoved(changes?.edges, e.id));
    return buildGraph(draft.nodes.map((n) => n.id), live, { timed: draft.kind === 'sequence' });
  }, [draft, changes]);
  const { peek, view, query, mode, selected, hiddenTypes } = state;
  // Only what emphasis reads: a speed or play toggle must not rebuild it, or the playing flow restarts from 0.
  const em = useMemo(
    () => emphasis(draft, graph, { peek, view, query, mode, selected, hiddenTypes }, changes),
    [draft, changes, graph, peek, view, query, mode, selected, hiddenTypes],
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  // Deep links: the hash mirrors view/node/lens without adding history entries.
  const hash = formatHash(state);
  useEffect(() => {
    if (!syncHash || hash === location.hash) return;
    history.replaceState(history.state, '', hash || location.pathname + location.search);
  }, [hash, syncHash]);
  useEffect(() => {
    if (!syncHash) return;
    // A new node in the hash is a new reveal, so the camera follows every deep link, not just the first.
    const onHash = () =>
      dispatch({
        type: 'replace',
        state: { ...parseHash(location.hash, known), reveal: stateRef.current.reveal + 1 },
      });
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, [known, syncHash]);

  const value = useMemo(() => ({ draft, changes, state, dispatch, graph, emphasis: em }), [draft, changes, state, graph, em]);
  const [inFlight] = useState(createInFlight);
  return (
    <DispatchContext.Provider value={dispatch}>
      <InFlightProvider value={inFlight}>
        <ExploreContext.Provider value={value}>{children}</ExploreContext.Provider>
      </InFlightProvider>
    </DispatchContext.Provider>
  );
}
