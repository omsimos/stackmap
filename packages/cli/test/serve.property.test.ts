import { connect } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { Agent, get, request } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as fc from 'fast-check';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { Diagnostic } from '@stackmap/schema';
import { isStale } from '../../viewer/src/live';
import { buildHtml } from '../src/commands';
import { CliError } from '../src/io';
import { isLocalHost, serve, type ServeHandle } from '../src/serve';

vi.mock('../src/commands', () => ({ buildHtml: vi.fn() }));
const watched = vi.hoisted(() => ({ rebuild: async () => {}, onError: (_: Error) => {}, stopped: Promise.resolve() }));
vi.mock('../src/watch', () => ({
  watchFile: (_path: string, build: (read: () => string) => Promise<void>, onError: (e: Error) => void) => {
    const rebuild = () => build(() => '');
    Object.assign(watched, { rebuild, onError });
    return { ready: rebuild(), close: () => watched.stopped };
  },
}));

const TEMPLATE = '<body>empty viewer</body>';
const FILE = join(mkdtempSync(join(tmpdir(), 'stackmap-serve-')), 'd.json');
afterAll(() => rmSync(dirname(FILE), { recursive: true, force: true }));

let server: ServeHandle | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const diagnosticOf = (code: string): Diagnostic => ({ code, severity: 'error', subject: '', message: `${code}\nsecond line`, evidence: {}, allowedFixes: [] });

type Outcome = { html: string } | { invalid: string } | { unreadable: string } | { crashes: string } | { stops: string };
const content = fc.constantFrom('one', 'two', '</body>', "$&$'");
const outcome: fc.Arbitrary<Outcome> = fc.oneof(
  { weight: 3, arbitrary: content.map((text) => ({ html: `<body>${text}</body>` })) },
  content.map((invalid) => ({ invalid })),
  content.map((unreadable) => ({ unreadable })),
  content.map((crashes) => ({ crashes })),
  content.map((stops) => ({ stops })),
);
const expectedCode = (o: Outcome) =>
  'html' in o ? null : 'invalid' in o ? o.invalid : 'unreadable' in o ? 'io/unreadable' : 'crashes' in o ? 'layout/failed' : 'io/watch-failed';

function plan(o: Outcome) {
  const build = vi.mocked(buildHtml);
  if ('html' in o) build.mockResolvedValueOnce({ ok: true, diagnostics: [], html: o.html });
  else if ('invalid' in o) build.mockResolvedValueOnce({ ok: false, diagnostics: [diagnosticOf(o.invalid)] });
  else if ('unreadable' in o) build.mockRejectedValueOnce(new CliError(o.unreadable));
  else if ('crashes' in o) build.mockRejectedValueOnce(new Error(o.crashes));
}

interface Event {
  event: string;
  data: string;
}
/** The events of a stream as an EventSource splits it; `until` waits for `count` of them. */
function listen(url: string) {
  const events: Event[] = [];
  let buffer = '';
  let wake = () => {};
  const req = get(`${url}/events`, (res) =>
    res.setEncoding('utf8').on('data', (chunk: string) => {
      const frames = (buffer + chunk).split('\n\n');
      buffer = frames.pop()!;
      for (const frame of frames) {
        const fields = Object.fromEntries(frame.split('\n').map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 2)]));
        if (fields.event) events.push({ event: fields.event, data: fields.data ?? '' });
      }
      wake();
    }),
  );
  req.on('error', () => {});
  const until = async (count: number) => {
    while (events.length < count) await new Promise<void>((r) => (wake = r));
  };
  return { events, until, close: () => req.destroy() };
}

const read = (url: string, method = 'GET', headers: Record<string, string> = {}) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    request(url, { method, headers }, (res) => {
      let body = '';
      res.setEncoding('utf8').on('data', (d: string) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode!, body }));
      if (res.headers['content-type'] === 'text/event-stream') {
        res.destroy();
        resolve({ status: res.statusCode!, body });
      }
    })
      .on('error', reject)
      .end();
  });
const buildOf = (html: string) => (JSON.parse(/id="stackmap-live">(.*?)<\/script>/.exec(html)![1]!) as { build: string }).build;
const withoutLive = (html: string) => html.replace(/<script type="application\/json" id="stackmap-live">.*?<\/script>/, '');

describe('serve', () => {
  it('serves the last good page, and tells every client the build it belongs to and what is wrong now', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(outcome, { minLength: 1, maxLength: 6 }), async (outcomes) => {
        const first = outcomes.find((o) => !('stops' in o)) ?? { html: '<body></body>' };
        plan(first);
        const s = await serve(FILE, { template: TEMPLATE, port: 0 });
        const client = listen(s.url);
        try {
          await client.until(1);
          let good = 'html' in first ? first.html : TEMPLATE;
          let previous = JSON.stringify(first);
          const builds = new Map<string, string>();
          for (const o of [first, ...outcomes]) {
            const seen = client.events.length;
            const changed = JSON.stringify(o) !== previous;
            previous = JSON.stringify(o);
            if (o !== first || changed) {
              plan(o);
              if ('stops' in o) watched.onError(new Error(o.stops));
              else await watched.rebuild();
            }
            if ('html' in o) good = o.html;
            await client.until(seen + Number(changed));

            const { body } = await read(s.url);
            expect(withoutLive(body)).toBe(good);
            const build = buildOf(body);
            if (good === TEMPLATE) expect(build).toBe('none');
            else expect(builds.get(build) ?? good).toBe(good);
            builds.set(build, good);

            const fresh = listen(s.url);
            await fresh.until(1);
            fresh.close();
            const status = JSON.parse(fresh.events[0]!.data) as { ok: boolean; build: string; diagnostics: Diagnostic[] };
            expect({ ok: status.ok, build: status.build, code: status.diagnostics[0]?.code ?? null }).toEqual({ ok: 'html' in o, build, code: expectedCode(o) });
            const told = client.events.slice(seen).map((e) => e.event);
            expect(told).toEqual(changed ? ['diagnostics'] : []);
            expect(client.events.filter((e) => e.event === 'diagnostics').at(-1)!.data).toBe(fresh.events[0]!.data);
          }
        } finally {
          client.close();
          await s.close();
        }
      }),
      { numRuns: 60 },
    );
  });

  it('has a tab reload exactly when another build than the one it shows is served, also one opened before a restart', async () => {
    const readable = outcome.filter((o) => !('stops' in o));
    await fc.assert(
      fc.asyncProperty(fc.option(readable, { nil: null }), readable, fc.array(outcome, { maxLength: 5 }), async (beforeRestart, first, later) => {
        const start = (o: Outcome) => (plan(o), serve(FILE, { template: TEMPLATE, port: 0 }));
        const servedBy = async (s: ServeHandle) => buildOf((await read(s.url)).body);
        const earlier = beforeRestart && (await start(beforeRestart));
        let shown = earlier && (await servedBy(earlier));
        await earlier?.close();

        const s = await start(first);
        shown ??= await servedBy(s);
        const client = listen(s.url);
        try {
          await client.until(1);
          for (const o of later) {
            plan(o);
            if ('stops' in o) watched.onError(new Error(o.stops));
            else await watched.rebuild();
          }
          const served = await servedBy(s);
          watched.onError(new Error('last'));
          while (!client.events.at(-1)!.data.includes('last')) await client.until(client.events.length + 1);
          for (const [i, { event, data }] of client.events.entries()) {
            if (event !== 'diagnostics') continue;
            const status = JSON.parse(data) as { ok: boolean; diagnostics: []; build: string };
            const reloads = client.events[i + 1]?.event === 'reload' || isStale({ events: '/events', build: shown }, status);
            expect(reloads).toBe(status.build !== 'none' && status.build !== shown);
            if (reloads) shown = status.build;
          }
          if (served !== 'none') expect(shown).toBe(served);
        } finally {
          client.close();
          await s.close();
        }
      }),
    );
  });

  it('ends as soon as the build under way has, whoever is connected or connects meanwhile', async () => {
    const paths = fc.array(fc.constantFrom('/', '/events', '/events', '/nope'), { maxLength: 4 });
    await fc.assert(
      fc.asyncProperty(paths, paths, async (before, meanwhile) => {
        plan({ html: '<body>page</body>' });
        let built = () => {};
        watched.stopped = new Promise((resolve) => (built = resolve));
        const s = await serve(FILE, { template: TEMPLATE, port: 0 });
        // Like a browser, it asks again over a connection whose last answer has ended.
        const agent = new Agent({ keepAlive: true });
        const visit = (path: string) => new Promise<void>((done) => get(`${s.url}${path}`, { agent }, (res) => done(void res.on('error', () => {}).resume())).on('error', () => done()));
        try {
          for (const path of before) await visit(path);
          let closed = false;
          const closing = s.close().then(() => (closed = true));
          for (const path of meanwhile) await visit(path);
          expect(closed).toBe(false);
          built();
          await Promise.race([closing, new Promise((resolve) => setTimeout(resolve, 1000))]);
          expect(closed).toBe(true);
        } finally {
          agent.destroy();
          watched.stopped = Promise.resolve();
        }
      }),
      { endOnFailure: true },
    );
  });

  it('answers any request line and keeps running', async () => {
    plan({ html: '<body>page</body>' });
    server = await serve(FILE, { template: TEMPLATE, port: 0 });
    const { url } = server;
    const { port, host } = new URL(url);
    const methods = ['GET', 'HEAD', 'POST', 'DELETE'];
    const known = ['/', '//', '///', '/?', '/?x=1', '/events', '/events?x', '/events/', '//events', '/%', '/%ff', '/..', '*', 'http://', 'http://[', '/\\', '/#'];
    const examples = known.flatMap((path) => methods.map((method): [string, string] => [path, method]));
    const target = fc.string({ unit: fc.constantFrom(...'/?#%[]@:.\\ab1&=;~|{}'), minLength: 1, maxLength: 12 });
    await fc.assert(
      fc.asyncProperty(target, fc.constantFrom(...methods), async (path, method) => {
        const status = await new Promise<number>((resolve, reject) => {
          const socket = connect(Number(port), '127.0.0.1', () => socket.write(`${method} ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
          socket.once('data', (d) => {
            socket.destroy();
            resolve(Number(String(d).split(' ')[1]));
          });
          socket.once('error', reject);
          socket.setTimeout(5000, () => {
            socket.destroy();
            reject(new Error('no answer'));
          });
        });
        const [pathname] = path.split('?', 1);
        const reads = method === 'GET' || method === 'HEAD';
        if (status !== 400) expect(status).toBe((reads && pathname === '/') || (method === 'GET' && pathname === '/events') ? 200 : 404);
        expect((await read(url)).status).toBe(200);
      }),
      { numRuns: examples.length + 150, examples, endOnFailure: true },
    );
  });

  it('answers a foreign Host with 403 on every path, and a HEAD with no body', async () => {
    plan({ html: '<body>page</body>' });
    server = await serve(FILE, { template: TEMPLATE, port: 0 });
    const { url } = server;
    const { port } = new URL(url);
    const host = fc.oneof(
      fc.constantFrom(`localhost:${port}`, `127.0.0.1:${port}`, 'localhost', '127.0.0.1', `evil.example:${port}`, `localhost:${port}.evil.example`, `localhost.evil.example:${port}`, `127.0.0.1:${Number(port) + 1}`),
      fc.domain().map((d) => `${d}:${port}`),
    );
    await fc.assert(
      fc.asyncProperty(host, fc.constantFrom('/', '/events', '/nope'), fc.constantFrom('GET', 'HEAD'), async (h, path, method) => {
        const { status, body } = await read(`${url}${path}`, method, { host: h });
        const ours = h === `localhost:${port}` || h === `127.0.0.1:${port}`;
        expect(status === 403).toBe(!ours);
        if (method === 'HEAD') expect(body).toBe('');
      }),
    );
  });
});

describe('isLocalHost', () => {
  const port = fc.oneof(fc.constantFrom(80, 443, 4400, 1, 65535), fc.integer({ min: 1, max: 65535 }));

  it('accepts the Host a client sends for a loopback URL, on any port', async () => {
    await fc.assert(
      fc.property(fc.constantFrom('localhost', '127.0.0.1'), port, (name, p) => {
        expect(isLocalHost(new URL(`http://${name}:${p}`).host, p)).toBe(true);
      }),
    );
  });

  it('accepts no other name or port', async () => {
    const near = fc.tuple(fc.constantFrom('localhost', '127.0.0.1', '', 'evil.example', 'localhost.', 'xlocalhost', '127.0.0.10', '[::1]'), fc.constantFrom('', ':', ':80', ':4400', ':0', '.evil.example', '@evil.example', ' '), fc.constantFrom('', ':80', ':4400'));
    await fc.assert(
      fc.property(fc.oneof(near.map((parts) => parts.join('')), fc.webAuthority({ withPort: true }), fc.string()), port, (host, p) => {
        const loopback = ['localhost', '127.0.0.1'].some((name) => host === `${name}:${p}` || (p === 80 && host === name));
        expect(isLocalHost(host, p)).toBe(loopback);
      }),
      { numRuns: 1000 },
    );
    expect(isLocalHost(undefined, 80)).toBe(false);
  });
});
