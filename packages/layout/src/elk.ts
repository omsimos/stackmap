import { spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { Worker as Thread } from 'node:worker_threads';
import type { ELK, ELKConstructorArguments, ElkNode } from 'elkjs/lib/elk-api';
import { runChild, threadPort } from './elk-io';

type ElkClass = new (args?: ELKConstructorArguments) => ELK;
const require = createRequire(import.meta.url);
// Required on first use, not imported: elkjs declares no module type, so for an import Node parses all 1.6 MB of it
// an extra time to find out, and most commands never lay out with it.
const elkApi = () => require('elkjs/lib/elk-api.js') as ElkClass;
const elkBundled = () => require('elkjs/lib/elk.bundled.js') as ElkClass;

/** ELK recurses along each connected run of the graph: a few hundred connected nodes overflow Node's ~1 MB stack. */
const ELK_STACK_MB = 256;

// A thread for Node: without a global `self`, elkjs's worker script exports its in-process worker, bridged to the port.
const NODE_THREAD = `
const { parentPort, workerData } = require('node:worker_threads');
const elk = new (require(workerData).Worker)();
elk.onmessage = ({ data }) => {
  try {
    parentPort.postMessage(data);
  } catch {
    // A GWT exception doesn't survive the structured clone.
    parentPort.postMessage({ id: data.id, error: { message: String((data.error && data.error.message) || data.error) } });
  }
};
parentPort.on('message', (msg) => elk.postMessage(msg));
`;

function threadElk(workerUrl: string): { elk: ELK; dispose: () => void } {
  const thread = new Thread(NODE_THREAD, { eval: true, workerData: workerUrl, resourceLimits: { stackSizeMb: ELK_STACK_MB } });
  const port = threadPort(thread);
  const elk = new (elkApi())({ workerFactory: () => port as never });
  return { elk, dispose: () => elk.terminateWorker() };
}

/**
 * ELK in-process where a global `self` exists: its worker script, run with `self` hidden, exports the in-process worker
 * instead of taking over `self.onmessage`. Bun's large-graph host on Windows, where the child process (a POSIX shell with ulimit) isn't available.
 */
function mainThreadElk(workerUrl: string): ELK {
  const mod: { exports: { Worker?: new () => unknown } } = { exports: {} };
  new Function('self', 'module', 'exports', readFileSync(workerUrl, 'utf8'))(undefined, mod, mod.exports);
  return new (elkApi())({ workerFactory: () => new mod.exports.Worker!() as never });
}

/** Bun's stack is fixed at startup by the OS limit and a JavaScriptCore option, and its workers ignore stack limits. */
const BUN_STACK_KB = 512 * 1024;
const BUN_CHILD = `
const { readFileSync } = require('node:fs');
const [workerUrl, apiUrl] = process.argv.slice(1);
const mod = { exports: {} };
new Function('self', 'module', 'exports', readFileSync(workerUrl, 'utf8'))(undefined, mod, mod.exports);
const elk = new (require(apiUrl))({ workerFactory: () => new mod.exports.Worker() });
let input = '';
process.stdin.on('data', (c) => (input += c)).on('end', () =>
  elk.layout(JSON.parse(input)).then(
    (out) => process.stdout.write(JSON.stringify(out)),
    (e) => {
      process.stderr.write(String((e && e.message) || e));
      process.exit(1);
    },
  ),
);
`;

/** For Bun's large graphs: ELK in a child Bun started with room for its recursion (the densest need ~100 MB). */
function childElk(workerUrl: string): { elk: ELK; dispose: () => void } {
  const apiUrl = require.resolve('elkjs/lib/elk-api.js');
  // The option only when the limit rose: telling JavaScriptCore the stack is bigger than it is crashes instead of throwing.
  const script = `if ulimit -s ${BUN_STACK_KB} 2>/dev/null; then export BUN_JSC_maxPerThreadStackUsage=${BUN_STACK_KB * 1024}; fi; exec "$0" -e "$1" "$2" "$3"`;
  const live = new Set<ChildProcess>();
  const layout = (graph: ElkNode) => {
    const child = spawn('/bin/sh', ['-c', script, process.execPath, BUN_CHILD, workerUrl, apiUrl]);
    live.add(child);
    child.once('close', () => live.delete(child));
    return runChild<ElkNode>(child, JSON.stringify(graph));
  };
  // A layout that threw elsewhere leaves its child running: kill it with the rest.
  return { elk: { layout } as never, dispose: () => live.forEach((c) => c.kill()) };
}

// elkjs's bundled build treats any runtime with a global `self` and no `document` as a web worker
// (Bun, Deno), hijacks `self.onmessage` and never exports its in-process worker. Give those runtimes
// a real Worker instead (a roomier child process for a large graph, above). Node keeps the in-process one, except for a large graph: that gets a thread with room for
// ELK's recursion (starting one costs more than laying out a small graph).
export function createElk(large: boolean): { elk: ELK; dispose: () => void } {
  const g = globalThis as { self?: unknown; document?: unknown; Worker?: unknown };
  const node = g.self === undefined && g.document === undefined;
  if (node ? !large : g.document !== undefined || g.Worker === undefined) return { elk: new (elkBundled())(), dispose: () => {} };
  const workerUrl = require.resolve('elkjs/lib/elk-worker.min.js');
  if (node) return threadElk(workerUrl);
  if (large) return process.platform === 'win32' ? { elk: mainThreadElk(workerUrl), dispose: () => {} } : childElk(workerUrl);
  const elk = new (elkApi())({ workerUrl });
  // A real Worker keeps the process alive until terminated; the in-process one has no terminate().
  return { elk, dispose: () => elk.terminateWorker() };
}
