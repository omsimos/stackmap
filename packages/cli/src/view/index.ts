import { runApp, type Frame, type Key, type Theme } from 'tui';
import { isLaneKind, type DiagramDraft } from '@stackmap/core';
import { layoutCells } from '@stackmap/layout';
import { announceLayout, validateFile, type CommandResult } from '../commands';
import { formatDiagnostic, summary } from '../format';
import { undrawnKind } from '../view-gate';
import { watchFile } from '../watch';
import { createViewApp, type ViewApp } from './app';
import { tuiMetrics } from './metrics';
import { paletteFor } from './palette';
import { NO_FOCUS, rasterize, rasterText } from './raster';
import { resolveTheme, type ThemeChoice } from './theme';

export interface ViewRun {
  redraw(): void;
  stop(): void;
  done(): Promise<number>;
}

export interface ViewOptions {
  watch: boolean;
  print: boolean;
  theme: ThemeChoice;
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
  env: NodeJS.ProcessEnv;
  /** a line to show the user now, before the terminal is taken */
  progress?: (line: string) => void;
  /** false holds the map still, as a test's screen needs; on by default */
  motion?: boolean;
  /** tests pass createTestApp here; defaults to tui's runApp */
  runner?: (options: { view(frame: Frame): void; keys(key: Key): boolean; mouse: true; theme: Theme }) => ViewRun;
}

const finished: CommandResult = { code: 0, stdout: '', stderr: '' };

function layoutOf(draft: DiagramDraft | null, progress?: (line: string) => void) {
  if (!draft) throw new Error('view needs a valid diagram unless it watches the file');
  announceLayout(draft, progress);
  return layoutCells(draft, tuiMetrics);
}

/** Reads the file again and shows it: null when it did, else the one line the footer shows instead. */
async function reload(file: string, app: ViewApp): Promise<string | null> {
  let result;
  try {
    result = validateFile(file);
  } catch (e) {
    return (e as Error).message;
  }
  if (!result.ok || !result.diagram) {
    const error = result.diagnostics.find((d) => d.severity === 'error');
    return error ? formatDiagnostic(error).split('\n').map((line) => line.trim()).join(' · ') : summary(result.diagnostics);
  }
  if (isLaneKind(result.diagram.kind)) return undrawnKind(result.diagram.kind);
  app.show(await layoutCells(result.diagram, tuiMetrics));
  return null;
}

export async function viewCommand(file: string, draft: DiagramDraft | null, options: ViewOptions): Promise<CommandResult> {
  if (options.print) return { ...finished, stdout: rasterText(rasterize(await layoutOf(draft, options.progress), paletteFor('dark'), NO_FOCUS, tuiMetrics)) };

  const { stdin, stdout, env } = options;
  const first = options.watch ? null : await layoutOf(draft, options.progress);
  const theme = await resolveTheme(options.theme, { input: stdin, output: stdout, env });
  const runner = options.runner ?? ((o) => runApp({ ...o, input: stdin, output: stdout }));

  let run: ViewRun | undefined;
  const app = createViewApp({ theme, metrics: tuiMetrics, quit: () => run?.stop(), motion: options.motion });
  const status = (message: string | null) => {
    app.report(message);
    run?.redraw();
  };
  // Started before the app takes the terminal, so a directory it can't watch fails on the normal screen.
  const watcher = options.watch ? watchFile(file, async () => status(await reload(file, app)), (e) => status(e.message)) : undefined;
  if (first) app.show(first);
  try {
    run = runner({ view: app.view, keys: app.keys, mouse: true, theme: app.theme });
    await run.done();
  } finally {
    await watcher?.close();
  }
  return finished;
}
