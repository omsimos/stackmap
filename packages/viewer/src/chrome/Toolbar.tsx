import { Eye, EyeOff, Filter, Focus, Moon, Presentation, Route, Search, Sun, Waypoints } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useExplore } from '../explore/ExploreContext';
import { isRouting } from '../explore/state';
import { useInScope } from '../explore/scope';
import type { ThemeChoice } from '../theme/theme';
import { ExportMenu } from './ExportMenu';
import { LensPanel } from './LensPanel';
import { PlayButton, SpeedButton } from './PlayButton';
import { SearchPanel } from './SearchPanel';
import { IconButton, PANEL_CLASS, PANEL_STYLE, ToolbarDivider } from './ui';

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || t.matches('input:not([type="checkbox"]), textarea, select'));
const inMenu = (t: EventTarget | null) => t instanceof Element && !!t.closest('[role="menu"]');
/** Whether a key may act as a single-key shortcut: not while typing, from an open menu, in a chord, or on key repeat. */
export const isShortcut = (e: KeyboardEvent) => !(typing(e.target) || e.metaKey || e.ctrlKey || e.altKey || e.repeat || inMenu(e.target));

export function Toolbar({
  theme,
  onToggleTheme,
  onPresent,
  focused = false,
  onFocus,
  hidden = false,
  onHide,
  exports = true,
  trace = true,
}: {
  theme: ThemeChoice;
  onToggleTheme: () => void;
  onPresent?: () => void;
  /** focus mode (Z): the canvas alone */
  focused?: boolean;
  onFocus?: () => void;
  /** folded to one button; the keys, the route hint and search keep working */
  hidden?: boolean;
  /** a button that hides the toolbar (H), and the one that brings it back */
  onHide?: () => void;
  /** the export menu; a page that embeds the viewer has no file of its own to export */
  exports?: boolean;
  /** the trace button; an embed that offers trace elsewhere can leave it out */
  trace?: boolean;
}) {
  const { state, dispatch } = useExplore();
  const inScope = useInScope();
  const [lensOpen, setLensOpen] = useState(false);
  const routing = isRouting(state.mode);
  const routingRef = useRef(false);
  routingRef.current = routing;
  const root = useRef<HTMLDivElement>(null);
  const searchButton = useRef<HTMLButtonElement>(null);
  const lensButton = useRef<HTMLButtonElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  // Popovers opened from the keyboard (`/`, or Enter/Space on the button: a click with detail 0) appear at once.
  const [searchByKey, setSearchByKey] = useState(false);
  const [lensByKey, setLensByKey] = useState(false);
  const originOf = (b: HTMLButtonElement | null) => (b ? `${b.offsetLeft + b.offsetWidth / 2}px 0` : '0 0');
  const next = theme === 'dark' ? 'light' : 'dark';
  const searchOpen = state.query !== null;
  // One popover at a time. Search lives in the explorer, where a page beside the viewer can open it too, so it wins;
  // the lens is hidden in the same render and closed for good just after.
  const lensShown = lensOpen && !searchOpen;
  useEffect(() => {
    if (searchOpen) setLensOpen(false);
  }, [searchOpen]);
  const closePopovers = useCallback(() => {
    setLensOpen(false);
    dispatch({ type: 'search', query: null });
  }, [dispatch]);
  // A search lives in the explorer, so without this it would go on dimming cards after its box has gone.
  useEffect(() => {
    if (hidden) closePopovers();
  }, [hidden, closePopovers]);
  useEffect(() => closePopovers, [closePopovers]);
  const picking = state.mode.kind === 'pickStart' || state.mode.kind === 'pickEnd' ? state.mode : null;

  // Escape from the page body clears the selection (cards, the stage and an open popover handle their own and stop it);
  // while a route is picked or shown it ends the route from any control too.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!inScope(e)) return;
      const onPage = e.target === document.body || e.target === document.documentElement;
      if (e.key === 'Escape' && !e.defaultPrevented && !typing(e.target) && (onPage || routingRef.current)) {
        dispatch({ type: 'clear' });
        return;
      }
      if (!isShortcut(e)) return;
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        dispatch({ type: 'toggleRoute' });
        return;
      }
      if (e.key !== '/') return;
      e.preventDefault();
      if (searchBox.current) return searchBox.current.focus();
      setSearchByKey(true);
      dispatch({ type: 'search', query: '' });
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [dispatch, inScope]);

  useEffect(() => {
    if (!searchOpen && !lensShown) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) closePopovers();
    };
    // Escape closes the popover alone, wherever focus is: captured before the cards and the stage, which clear on it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !inScope(e) || inMenu(e.target)) return;
      const inToolbar = !!root.current?.contains(e.target as Node);
      if (typing(e.target) && !inToolbar) return;
      e.preventDefault();
      e.stopPropagation();
      closePopovers();
      if (inToolbar) (searchOpen ? searchButton : lensButton).current?.focus();
    };
    addEventListener('pointerdown', onDown);
    addEventListener('keydown', onKey, { capture: true });
    return () => {
      removeEventListener('pointerdown', onDown);
      removeEventListener('keydown', onKey, { capture: true });
    };
  }, [searchOpen, lensShown, closePopovers, inScope]);

  return (
    <div
      ref={root}
      // A click on a popover's padding leaves focus in here, where an embedded viewer still hears its keys.
      tabIndex={-1}
      className={`${PANEL_CLASS} relative flex shrink-0 items-center gap-0.5 p-1.5 outline-none @max-md:shrink @max-md:flex-wrap`}
      style={PANEL_STYLE}
    >
      {hidden ? (
        <IconButton ref={searchButton} label="Show the toolbar (H)" onClick={onHide}>
          <Eye size={17} strokeWidth={1.75} />
        </IconButton>
      ) : (
        <>
          <IconButton
            ref={searchButton}
            label="Search nodes (/)"
            pressed={searchOpen}
            expanded={searchOpen}
            onClick={(e) => {
              setSearchByKey(e.detail === 0);
              dispatch({ type: 'search', query: searchOpen ? null : '' });
            }}
          >
            <Search size={17} strokeWidth={1.75} />
          </IconButton>
          <IconButton
            ref={lensButton}
            label="Filter by type"
            pressed={lensShown || state.hiddenTypes.size > 0}
            expanded={lensShown}
            onClick={(e) => {
              dispatch({ type: 'search', query: null });
              setLensByKey(e.detail === 0);
              setLensOpen(!lensShown);
            }}
          >
            <Filter size={17} strokeWidth={1.75} />
          </IconButton>
          {trace && (
            <IconButton
              label="Trace upstream and downstream of the selection"
              pressed={state.mode.kind === 'trace'}
              disabled={routing}
              onClick={() => dispatch({ type: 'toggleTrace' })}
            >
              <Route size={17} strokeWidth={1.75} />
            </IconButton>
          )}
          <IconButton label="Route between two nodes (R)" pressed={routing} onClick={() => dispatch({ type: 'toggleRoute' })}>
            <Waypoints size={17} strokeWidth={1.75} />
          </IconButton>
          <PlayButton />
          <SpeedButton />
          <ToolbarDivider />
          {onPresent && (
            <IconButton label="Present (F)" onClick={onPresent}>
              <Presentation size={17} strokeWidth={1.75} />
            </IconButton>
          )}
          {/* A phone's toolbar has no room for these; Z and H still work there with a keyboard. */}
          <span className="contents @max-md:hidden">
            {onFocus && (
              <IconButton label={focused ? 'Leave focus (Z)' : 'Focus on the canvas (Z)'} pressed={focused} onClick={onFocus}>
                <Focus size={17} strokeWidth={1.75} />
              </IconButton>
            )}
            {onHide && (
              <IconButton label="Hide the toolbar (H)" onClick={onHide}>
                <EyeOff size={17} strokeWidth={1.75} />
              </IconButton>
            )}
          </span>
          <IconButton label={`Switch to ${next} theme`} onClick={onToggleTheme}>
            {theme === 'dark' ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
          </IconButton>
          {exports && <ExportMenu />}
        </>
      )}
      {/* Always mounted, so screen readers announce the hint when its text arrives. */}
      <p
        role="status"
        className={picking ? `${PANEL_CLASS} absolute top-full left-0 mt-2 w-max px-3 py-2 text-[12.5px] text-fg` : 'sr-only'}
        style={picking ? PANEL_STYLE : undefined}
      >
        {picking && (
          <>
            {picking.kind === 'pickStart' ? 'Pick where the route starts' : 'Now pick where it ends'}
            {/* The space keeps the two phrases apart for screen readers; ml-2 alone only spaces them visually. */}{' '}
            <span className="ml-1 text-fg-muted">Esc cancels</span>
          </>
        )}
      </p>
      {searchOpen && <SearchPanel box={searchBox} origin={searchByKey ? undefined : originOf(searchButton.current)} />}
      {lensShown && <LensPanel origin={lensByKey ? undefined : originOf(lensButton.current)} />}
    </div>
  );
}
