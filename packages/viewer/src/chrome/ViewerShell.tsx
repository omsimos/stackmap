import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { CHANGE_STATUSES, countChanges, KIND_LABELS, type DiagramChanges, type DiagramDraft, type LaidOutDiagram } from '@stackmap/core';
import { ChangeSign } from '../card/ChangeMark';
import { CanvasPanel } from '../canvas/CanvasPanel';
import { DiagramCanvas } from '../canvas/DiagramCanvas';
import { ExploreProvider, useExplore } from '../explore/ExploreContext';
import { readLiveConfig, readShown } from '../live';
import { revealChrome } from '../motion/motion';
import type { ThemeChoice } from '../theme/theme';
import { Inspector } from './Inspector';
import { PresentBar } from './Presentation';
import { shell as shellReducer, SHELL } from './shell';
import { isShortcut, Toolbar } from './Toolbar';
import { ViewTabs } from './ViewTabs';

/** Below this width the inspector starts collapsed (Q27). */
const INSPECTOR_BREAKPOINT = 1100;

const DIAGRAM_ID = 'sm-diagram';

const SITE_URL = 'https://stackmap.omsimos.com/';

/** The stackmap mark in the theme's own colours: the lockup's ink, edge grey and database blue. */
function StackmapMark() {
  return (
    <svg width="20" height="20" viewBox="3 3 42 42" aria-hidden="true">
      <path d="M12 28.5v-1.5q0-3 3-3h18q3 0 3-3v-1.5" fill="none" stroke="var(--sm-text)" strokeWidth="3.5" strokeLinejoin="round" />
      <rect x="3" y="30" width="18" height="12" rx="3.5" fill="var(--sm-edge)" />
      <rect x="27" y="6" width="18" height="12" rx="3.5" fill="var(--sm-database-accent)" />
    </svg>
  );
}

function ViewCaption() {
  const { draft, state } = useExplore();
  const caption = draft.views?.find((v) => v.id === state.view)?.caption;
  return caption ? <p className="px-8 pt-3 text-[13px] text-fg-muted">{caption}</p> : null;
}

const counted = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What the diagram holds now: a comparison's removed parts are counted beside it, not in it. */
function Counts({ draft, changes }: { draft: DiagramDraft; changes?: DiagramChanges }) {
  const gone = (list: 'nodes' | 'edges') => Object.values(changes?.[list] ?? {}).filter((c) => c.status === 'removed').length;
  const counts = changes && countChanges(changes);
  return (
    <span className="ml-auto flex shrink-0 items-center gap-3 self-center text-[14px] whitespace-nowrap text-fg-muted max-md:hidden">
      {counts &&
        CHANGE_STATUSES.filter((s) => counts[s]).map((s) => (
          <span key={s} className="flex items-center gap-0.5 tabular-nums">
            <ChangeSign status={s} />
            {counts[s]} <span className="sr-only">{s}</span>
          </span>
        ))}
      <span>
        {counted(draft.nodes.length - gone('nodes'), 'node')} · {counted(draft.edges.length - gone('edges'), 'connection')}
      </span>
    </span>
  );
}

function Badge({ className = '', children }: { className?: string; children: string }) {
  return (
    <span className={`shrink-0 rounded-lg bg-panel px-2 py-0.5 text-[13px] text-fg-muted ${className}`} style={{ boxShadow: 'inset 0 0 0 1px var(--sm-panel-border)' }}>
      {children}
    </span>
  );
}

export function ViewerShell({
  diagram,
  theme,
  onToggleTheme,
  titleAs: Title = 'h1',
}: {
  diagram: LaidOutDiagram;
  theme: ThemeChoice;
  onToggleTheme: () => void;
  /** h2 when the shell sits in a page that has its own h1 and main landmark (the website); its main is then a plain div */
  titleAs?: 'h1' | 'h2';
}) {
  const { draft, changes } = diagram;
  const Main = Title === 'h1' ? 'main' : 'div';
  const [inspectorCollapsed, setInspectorCollapsed] = useState(() => innerWidth < INSPECTOR_BREAKPOINT);
  const shell = useRef<HTMLDivElement>(null);
  // Focus (Z), presentation (F) and the folded toolbar (H): the rules are in ./shell.
  const [view, dispatchShell] = useReducer(shellReducer, SHELL);
  const { focused, presenting, toolbarHidden } = view;
  // Read by the key and full screen listeners, which subscribe once. `present` moves it ahead of the render, so a
  // full screen change that lands first already sees where the presentation is going.
  const latest = useRef(view);
  latest.current = view;
  // Full screen lands frames after the presentation toggles, and resizes the stage a second time.
  const [fullscreen, setFullscreen] = useState(false);
  // Our own request to leave is on its way: the change it brings is not the reader ending the presentation.
  const leaving = useRef(false);
  const enterFullscreen = useCallback(() => void shell.current?.requestFullscreen?.().catch(() => {}), []);
  const leaveFullscreen = useCallback(() => {
    leaving.current = true;
    document.exitFullscreen().catch(() => (leaving.current = false));
  }, []);
  const present = useCallback(
    (on: boolean) => {
      latest.current = shellReducer(latest.current, { type: 'present', on });
      dispatchShell({ type: 'present', on });
      // Chromium ignores a request to enter until it has left; the change listener asks then.
      if (leaving.current) return;
      if (on) enterFullscreen();
      else if (document.fullscreenElement) leaveFullscreen();
    },
    [enterFullscreen, leaveFullscreen],
  );
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((key !== 'f' && key !== 'z' && key !== 'h') || !isShortcut(e)) return;
      // Z and H do nothing while presenting, so they leave the key to the page too.
      if (key !== 'f' && latest.current.presenting) return;
      e.preventDefault();
      if (key === 'f') present(!latest.current.presenting);
      else if (key === 'z') dispatchShell({ type: 'focus', on: !latest.current.focused });
      else dispatchShell({ type: 'toolbar', hidden: !latest.current.toolbarHidden });
    };
    const onFullscreen = () => {
      setFullscreen(!!document.fullscreenElement);
      if (document.fullscreenElement) {
        // A request that resolved after the presentation already ended (a quick F, F): leave full screen again.
        if (!latest.current.presenting) leaveFullscreen();
      } else if (leaving.current) {
        leaving.current = false;
        if (latest.current.presenting) enterFullscreen();
      } else {
        // Leaving full screen (Esc in the browser's own handling) ends the presentation too.
        present(false);
      }
    };
    addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFullscreen);
    return () => {
      removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFullscreen);
    };
  }, [present, enterFullscreen, leaveFullscreen]);
  // Read during render: the canvas (a child) records what it shows in its own layout effect, which runs first.
  const [reloaded] = useState(() => readLiveConfig(document) !== null && readShown() !== null);
  useLayoutEffect(() => {
    const root = shell.current;
    // A live reload after a save keeps the chrome still; only the diagram's changes animate.
    if (!root || reloaded) return;
    const motion = revealChrome([...root.querySelectorAll<HTMLElement>('.sm-panel, aside[aria-label="Inspector"]')]);
    return () => motion.cancel();
  }, [reloaded]);
  return (
    <ExploreProvider draft={draft} changes={changes}>
      <div ref={shell} data-presenting={presenting || undefined} data-focused={focused || undefined} className="@container flex h-full flex-col bg-page font-sans text-fg">
        {!presenting && !focused && (
        <header className="mx-8 mt-4 flex gap-8 border-b border-divider @max-2xl:mx-4 @max-2xl:mt-2 @max-xl:flex-wrap @max-xl:gap-x-4 @max-xl:gap-y-0">
          <div className="flex max-w-[45%] min-w-0 items-center gap-3 py-3 @max-xl:max-w-full @max-xl:basis-full @max-xl:pb-1">
            <a
              href={SITE_URL}
              target="_blank"
              rel="noopener"
              title="Made with stackmap"
              className="sm-press grid size-8 shrink-0 place-items-center rounded-[10px] bg-panel hover:bg-page"
              style={{ boxShadow: 'inset 0 0 0 1px var(--sm-panel-border)' }}
            >
              <StackmapMark />
              <span className="sr-only">stackmap website (opens in a new tab)</span>
            </a>
            <Title className="truncate text-[20px] leading-7 font-semibold tracking-tight">{draft.title}</Title>
            <Badge className={draft.illustrative ? '@max-4xl:hidden' : ''}>{KIND_LABELS[draft.kind]}</Badge>
            {draft.illustrative && <Badge>Illustrative</Badge>}
          </div>
          <ViewTabs controls={DIAGRAM_ID} />
          <Counts draft={draft} changes={changes} />
        </header>
        )}
        {!presenting && !focused && <ViewCaption />}
        <Main className={`relative flex min-h-0 flex-1 gap-3 @max-2xl:gap-2 ${presenting ? '' : focused ? 'p-3' : 'px-8 pt-4 pb-6 @max-2xl:px-3 @max-2xl:pt-3 @max-2xl:pb-3'}`}>
          <section
            id={DIAGRAM_ID}
            role="tabpanel"
            aria-label="Diagram"
            className={`@container/stage relative min-w-0 flex-1 overflow-hidden bg-stage ${presenting ? '' : 'rounded-[20px]'}`}
            style={presenting ? undefined : { boxShadow: 'inset 0 0 0 1px var(--sm-panel-border)' }}
          >
            <DiagramCanvas diagram={diagram} chrome={!presenting} stage={`${focused ? 'focus' : ''}${fullscreen ? ' fullscreen' : ''}`}>
              <CanvasPanel position="top-left" className="flex max-w-[calc(100%-30px)]">
                <Toolbar
                  theme={theme}
                  onToggleTheme={onToggleTheme}
                  onPresent={() => present(true)}
                  focused={focused}
                  onFocus={() => dispatchShell({ type: 'focus', on: !focused })}
                  hidden={toolbarHidden}
                  onHide={() => dispatchShell({ type: 'toolbar', hidden: !toolbarHidden })}
                />
              </CanvasPanel>
            </DiagramCanvas>
            {presenting && <PresentBar onExit={() => present(false)} />}
          </section>
          {!presenting && !focused && <Inspector collapsed={inspectorCollapsed} onToggle={() => setInspectorCollapsed((v) => !v)} />}
        </Main>
      </div>
    </ExploreProvider>
  );
}
