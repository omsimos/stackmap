import { lazy, Suspense } from 'react';
import type { LaidOutDiagram } from '@stackmap/core';
import { isLive, LiveToast, useLiveStatus } from './chrome/LiveToast';
import { ViewerShell } from './chrome/ViewerShell';
import { readEmbeddedDiagram } from './data';
import { useTheme } from './theme/theme';

type Loaded = { diagram: LaidOutDiagram } | { error: string } | null;

function load(): Loaded {
  try {
    const diagram = readEmbeddedDiagram(document);
    return diagram && { diagram };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const loaded = load();
if (loaded && 'diagram' in loaded) document.title = `${loaded.diagram.draft.title} · stackmap`;

function Notice({ children }: { children: string }) {
  return (
    <main className="grid h-full place-items-center bg-page p-8 font-sans text-[14px] text-fg-muted">
      <p role="status">{children}</p>
    </main>
  );
}

const DevPages = import.meta.env.DEV ? lazy(() => import('./pages/DevPages')) : null;

function Page() {
  const { theme, toggle } = useTheme();
  if (loaded && 'error' in loaded) return <Notice>{loaded.error}</Notice>;
  if (loaded) return <ViewerShell diagram={loaded.diagram} theme={theme} onToggleTheme={toggle} />;
  if (isLive()) return <Notice>Waiting for a valid diagram…</Notice>;
  if (DevPages) return <Suspense><DevPages theme={theme} toggle={toggle} /></Suspense>;
  return <Notice>No diagram embedded. Create one with `stackmap deliver`.</Notice>;
}

export function App() {
  const live = useLiveStatus();
  return (
    <>
      <Page />
      <LiveToast status={live} hasDiagram={!!loaded && 'diagram' in loaded} />
    </>
  );
}
