import { createHash } from 'node:crypto';
import type { Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename } from 'node:path';
import type { Diagnostic } from '@stackmap/schema';
import { buildHtml, readEarlier } from './commands';
import { CliError, CompareError, reason } from './io';
import { watchFile } from './watch';

/** Present only in served pages: the viewer opens an EventSource when it finds this block. */
export const LIVE_BLOCK_ID = 'stackmap-live';
const liveBlock = (build: string) =>
  `<script type="application/json" id="${LIVE_BLOCK_ID}">${JSON.stringify({ events: '/events', build })}</script>`;
const PORT_ATTEMPTS = 20;

export interface ServeHandle {
  url: string;
  close(): Promise<void>;
}

interface ServeOptions {
  template: string;
  /** 0 = any free port */
  port: number;
  /** an earlier version to show the changes from, read once: it is the fixed point the edits are compared with */
  compare?: string;
  log?: (line: string) => void;
}

// The build id lets a page that outlived a serve restart notice it is stale and reload.
const withLive = (html: string, build: string) => {
  const at = html.lastIndexOf('</body>');
  return at < 0 ? html + liveBlock(build) : html.slice(0, at) + liveBlock(build) + html.slice(at);
};

const diagnostic = (code: string, message: string, fix: string, path: string): Diagnostic => ({
  code,
  severity: 'error',
  subject: '',
  message,
  evidence: { path },
  allowedFixes: [fix],
});

function failedBuild(e: Error, path: string): Diagnostic {
  if (e instanceof CompareError) return diagnostic('compare/mismatch', e.message, 'start stackmap serve again without --compare, or with another earlier version', path);
  if (e instanceof CliError) return diagnostic('io/unreadable', e.message, `restore ${basename(path)}`, path);
  return diagnostic('layout/failed', `layout failed: ${e.message}`, 'report this with the diagram attached', path);
}

/** DNS rebinding: a foreign page resolving its own name to 127.0.0.1 would send its own Host. */
export function isLocalHost(host: string | undefined, port: number): boolean {
  // Clients leave the port out of Host when it is http's default.
  const suffixes = port === 80 ? [':80', ''] : [`:${port}`];
  return suffixes.some((s) => host === `127.0.0.1${s}` || host === `localhost${s}`);
}

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const tryPort = (p: number, left: number) => {
      const onError = (e: NodeJS.ErrnoException) => {
        server.off('listening', onListening);
        if (e.code === 'EADDRINUSE' && port !== 0 && left > 1 && p < 65535) tryPort(p + 1, left - 1);
        else reject(new CliError(`cannot listen on 127.0.0.1:${p}: ${reason(e)}`));
      };
      const onListening = () => {
        server.off('error', onError);
        resolve((server.address() as AddressInfo).port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      // Loopback only, plus the Host check in the handler (loopback alone doesn't stop DNS rebinding).
      server.listen(p, '127.0.0.1');
    };
    tryPort(port, PORT_ATTEMPTS);
  });
}

export async function serve(path: string, { template, port, compare, log = () => {} }: ServeOptions): Promise<ServeHandle> {
  const earlier = compare === undefined ? undefined : readEarlier(compare);
  let build = 'none';
  let page = withLive(template, build);
  let state: { ok: boolean; diagnostics: Diagnostic[]; build: string } = { ok: false, diagnostics: [], build };
  let lastInput = '';
  const clients = new Set<ServerResponse>();

  /** A tab reloads when the build in here isn't the one it shows. */
  const sendState = (res: ServerResponse) => res.write(`event: diagnostics\ndata: ${JSON.stringify(state)}\n\n`);

  const publish = (next: { ok: boolean; diagnostics: Diagnostic[] }, html?: string) => {
    const key = createHash('sha256').update(JSON.stringify(next)).update(html ?? '').digest('hex');
    if (key === lastInput) return; // a save that changed nothing
    lastInput = key;
    const first = build === 'none';
    if (html !== undefined) {
      build = createHash('sha256').update(html).digest('hex').slice(0, 16);
      page = withLive(html, build);
    }
    state = { ...next, build };
    clients.forEach(sendState);
    if (html !== undefined) {
      log(`✓ ${basename(path)} ${first ? 'ready' : 'reloaded'}`);
    } else {
      const errors = state.diagnostics.filter((d) => d.severity === 'error').length;
      log(`✗ ${basename(path)}: ${errors} error${errors === 1 ? '' : 's'}; keeping the last good version`);
    }
  };

  const rebuild = async (read: () => string) => {
    try {
      const result = await buildHtml(read(), template, log, earlier);
      publish({ ok: result.ok, diagnostics: result.diagnostics }, result.html);
    } catch (e) {
      publish({ ok: false, diagnostics: [failedBuild(e as Error, path)] });
    }
  };

  const watcher = watchFile(path, rebuild, (e) =>
    publish({ ok: false, diagnostics: [diagnostic('io/watch-failed', e.message, 'restart stackmap serve', path)] }),
  );
  await watcher.ready;

  let bound = 0;
  // Not a static import: that makes Node load its whole web client, 20 ms on every command.
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    if (!isLocalHost(req.headers.host, bound)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return void res.end('forbidden host');
    }
    // Not `new URL`: it throws on a path like `//`, and any page in the user's browser can send one.
    const pathname = (req.url ?? '/').split('?', 1)[0];
    const read = req.method === 'GET' || req.method === 'HEAD';
    if (read && pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : page);
    } else if (req.method === 'GET' && pathname === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write('retry: 1000\n\n');
      sendState(res);
      clients.add(res);
      req.on('close', () => clients.delete(res));
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });

  const keepAlive = setInterval(() => clients.forEach((res) => res.write(': ping\n\n')), 15_000);

  bound = await listen(server, port).catch((e) => {
    void watcher.close();
    clearInterval(keepAlive);
    throw e;
  });
  return {
    url: `http://127.0.0.1:${bound}`,
    close: async () => {
      clearInterval(keepAlive);
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      clients.forEach((res) => res.end());
      await watcher.close();
      // A tab whose stream ended asks for a new one, over a connection the server would wait for.
      server.closeAllConnections();
      await closed;
    },
  };
}
