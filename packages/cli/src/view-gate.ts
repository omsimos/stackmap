import { isLaneKind, type DiagramKind } from '@stackmap/core';
import type { CommandResult } from './commands';

const VIEW_MIN_NODE = 24;

export const undrawnKind = (kind: DiagramKind) => `stackmap view doesn't draw ${kind} diagrams yet. stackmap serve shows it in a browser.`;

const refuse = (message: string): CommandResult => ({ code: 2, stdout: '', stderr: `${message}\n` });

/** null when view may run; else the exit-2 result that says why not. Never loads `tui`, so it runs on Node 22. */
export function viewGate(input: { nodeVersion: string; kind?: DiagramKind; print: boolean; stdinTTY: boolean; stdoutTTY: boolean; term?: string }): CommandResult | null {
  const { nodeVersion, kind, print, stdinTTY, stdoutTTY, term } = input;
  if (Number(nodeVersion.split('.')[0]) < VIEW_MIN_NODE)
    return refuse(`stackmap view needs Node ${VIEW_MIN_NODE} or later (this is ${nodeVersion}). stackmap serve shows the diagram in a browser.`);
  if (kind && isLaneKind(kind)) return refuse(undrawnKind(kind));
  // tui writes nothing to a dumb terminal until the app stops.
  if (!print && (!(stdinTTY && stdoutTTY) || term === 'dumb')) return refuse('stackmap view needs a terminal; use --print for text output');
  return null;
}
