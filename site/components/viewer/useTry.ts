'use client';

import { useState } from 'react';
import { useExplore } from '@stackmap/viewer/src/explore/ExploreContext';
import { isRouting } from '@stackmap/viewer/src/explore/state';

export type Try = 'select' | 'trace' | 'route' | 'find' | 'views' | 'play';

// What the buttons show off in the landing's diagram, by its own ids.
const SHOW = { select: 'api', route: ['storefront', 'orders'], query: 'orders', view: 'checkout' } as const;

/**
 * Buttons that each put the real viewer in one state: the modes are exclusive, and Play runs over any of them.
 * `shown` is the mode to describe: Play from its press until it stops or the mode under it changes, else the one on.
 */
export function useTry() {
  const { state, dispatch } = useExplore();
  // The mode Play was pressed over, until the flow stops or that mode changes.
  const [playedOver, setPlayedOver] = useState<Try | null>();
  const tracing = state.mode.kind === 'trace';
  const active: Try | null = isRouting(state.mode) ? 'route' : state.query !== null ? 'find' : state.selected && tracing ? 'trace' : state.selected ? 'select' : state.view ? 'views' : null;
  const played = state.playing && playedOver === active;
  if (playedOver !== undefined && !played) setPlayedOver(undefined);
  const on = (id: Try) => (id === 'play' ? state.playing : active === id);
  const reset = () => {
    dispatch({ type: 'clear' });
    if (tracing) dispatch({ type: 'toggleTrace' });
    if (state.view) dispatch({ type: 'view', id: null });
  };
  const go = (id: Try) => {
    if (id === 'play') {
      setPlayedOver(active);
      return dispatch({ type: 'togglePlay' });
    }
    const wasOn = on(id);
    reset();
    if (wasOn) return;
    if (id === 'select' || id === 'trace') {
      dispatch({ type: 'select', id: SHOW.select });
      if (id === 'trace') dispatch({ type: 'toggleTrace' });
    } else if (id === 'route') {
      dispatch({ type: 'toggleRoute' });
      dispatch({ type: 'select', id: SHOW.route[0] });
      dispatch({ type: 'select', id: SHOW.route[1] });
    } else if (id === 'find') dispatch({ type: 'search', query: SHOW.query });
    else dispatch({ type: 'view', id: SHOW.view });
  };
  const shown = played ? 'play' : active;
  return { on, go, shown };
}
