import { EventEmitter } from 'node:events';
import * as fc from 'fast-check';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { failure } from '../src/commands';
import { CliError } from '../src/io';
import { serve } from '../src/serve';

const net = vi.hoisted(() => ({ refuses: (_port: number): string | null => null, tried: [] as number[], server: null as EventEmitter | null }));
const watcher = vi.hoisted(() => ({ closed: 0 }));
const ANY_FREE = 50_000;

vi.mock('node:http', () => ({
  createServer: () => {
    let bound = 0;
    const server = Object.assign(new EventEmitter(), {
      address: () => ({ port: bound }),
      close: (done: () => void) => done(),
      closeAllConnections: () => {},
      listen: (port: number, host: string) => {
        if (host !== '127.0.0.1') throw new Error(`listens on ${host}`);
        net.tried.push(port);
        const code = port > 65535 ? 'ERR_SOCKET_BAD_PORT' : net.refuses(port);
        queueMicrotask(() => {
          if (code) return server.emit('error', Object.assign(new Error(code), { code }));
          bound = port || ANY_FREE;
          server.emit('listening');
        });
      },
    });
    net.server = server;
    return server;
  },
}));
vi.mock('../src/watch', () => ({ watchFile: () => ({ ready: Promise.resolve(), close: async () => void watcher.closed++ }) }));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

const ATTEMPTS = 20;
const asked = fc.oneof(fc.integer({ min: 1, max: 65535 }), fc.integer({ min: 65505, max: 65535 }), fc.constantFrom(0, 80, 4400));
/** Offsets from the port asked for that are taken: a run from the first one, then a few more. */
const taken = fc.tuple(fc.nat(24), fc.array(fc.nat(30), { maxLength: 5 })).map(([run, more]) => new Set([...Array(run).keys(), ...more]));

it('binds the first free port from the one asked for, within 20 and never past 65535, or says which one it gave up on', async () => {
  await fc.assert(
    fc.asyncProperty(asked, taken, fc.constantFrom('EADDRINUSE', 'EADDRINUSE', 'EADDRINUSE', 'EACCES'), async (port, offsets, code) => {
      net.tried = [];
      watcher.closed = 0;
      net.refuses = (p) => (offsets.has(p - port) && (port !== 0 || code === 'EACCES') ? code : null);
      const candidates = port === 0 ? [0] : Array.from({ length: ATTEMPTS }, (_, i) => port + i).filter((p) => p <= 65535);
      const free = candidates.find((p) => net.refuses(p) === null);
      const stopsAtOnce = code === 'EACCES' && net.refuses(port) !== null;

      const result = await serve('/d/d.json', { template: '', port }).catch((e: unknown) => e);
      if (free === undefined || stopsAtOnce) {
        const last = stopsAtOnce ? port : candidates.at(-1)!;
        expect(result).toBeInstanceOf(CliError);
        expect(failure(result)).toEqual({ code: 2, stdout: '', stderr: `stackmap: cannot listen on 127.0.0.1:${last}: ${code}\n` });
        expect(watcher.closed).toBe(1);
        expect(vi.getTimerCount()).toBe(0);
      } else {
        const handle = result as Awaited<ReturnType<typeof serve>>;
        expect(handle.url).toBe(`http://127.0.0.1:${free || ANY_FREE}`);
        expect(net.tried).toEqual(candidates.slice(0, candidates.indexOf(free) + 1));
        await handle.close();
        expect(vi.getTimerCount()).toBe(0);
      }
      expect([net.server!.listenerCount('error'), net.server!.listenerCount('listening')]).toEqual([0, 0]);
    }),
    { numRuns: 400 },
  );
});
