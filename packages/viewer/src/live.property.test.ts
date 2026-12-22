import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schemaId } from './explore/draft.arbitrary';
import { clearStoredViewport, connectLive, LIVE_ELEMENT_ID, readLiveConfig, readShown, readStoredViewport, storeShown, storeViewport, type LiveStatus } from './live';

const LIFETIME = 10_000;
const page = (text: string) => {
  const doc = document.implementation.createHTMLDocument();
  const block = doc.createElement('script');
  block.type = 'application/json';
  block.id = LIVE_ELEMENT_ID;
  block.textContent = text;
  doc.body.append(block);
  return doc;
};
const junk = fc.oneof(fc.string({ unit: 'binary' }), fc.json());
const finite = fc.double({ noNaN: true, noDefaultInfinity: true });

afterEach(() => sessionStorage.clear());

describe('the live block', () => {
  it('is read only when it names an events address, and never throws', () =>
    fc.assert(
      fc.property(fc.oneof(junk, fc.record({ events: fc.oneof(fc.webPath(), fc.jsonValue()), build: fc.oneof(schemaId, fc.jsonValue()) }, { requiredKeys: [] }).map((v) => JSON.stringify(v))), (text) => {
        const cfg = readLiveConfig(page(text));
        if (!cfg) return;
        const given = JSON.parse(text) as { events: string; build?: unknown };
        expect(cfg).toEqual({ events: given.events, build: typeof given.build === 'string' ? given.build : 'none' });
      }),
      { numRuns: 300 },
    ));
});

describe('what a live reload keeps', () => {
  it('is the camera, exactly, for ten seconds or until it has been applied', () =>
    fc.assert(
      fc.property(finite, finite, fc.double({ min: 0, minExcluded: true, max: 1e6, noNaN: true }), fc.nat(2e12), fc.integer({ min: -LIFETIME, max: 3 * LIFETIME }), (x, y, k, now, later) => {
        storeViewport({ x, y, k }, now);
        const kept = later >= 0 && later < LIFETIME ? { x: x + 0, y: y + 0, k } : null;
        expect(readStoredViewport(now + later)).toEqual(kept);
        expect(readStoredViewport(now + later)).toEqual(kept);
        clearStoredViewport();
        expect(readStoredViewport(now + later)).toBeNull();
      }),
      { numRuns: 300 },
    ));

  it('is every id that was on screen', () =>
    fc.assert(
      fc.property(fc.uniqueArray(fc.string({ unit: 'binary' })), (ids) => {
        storeShown(ids);
        expect(readShown()).toEqual(new Set(ids));
      }),
    ));

  it('is nothing at all when the store holds something else', () =>
    fc.assert(
      fc.property(junk, (text) => {
        sessionStorage.setItem('stackmap:viewport', text);
        sessionStorage.setItem('stackmap:shown', text);
        const camera = readStoredViewport(1);
        if (camera) expect(camera.k > 0 && [camera.x, camera.y, camera.k].every(Number.isFinite)).toBe(true);
        const shown = readShown();
        if (shown) expect([...shown].every((id) => typeof id === 'string')).toBe(true);
      }),
      { numRuns: 300 },
    ));
});

describe('a page of stackmap serve', () => {
  const reload = vi.fn();
  class Source extends EventTarget {
    static readonly CLOSED = 2;
    static latest: Source;
    readyState = 1;
    constructor(readonly url: string) {
      super();
      Source.latest = this;
    }
    close() {
      this.readyState = Source.CLOSED;
    }
  }
  beforeEach(() => {
    vi.stubGlobal('EventSource', Source);
    vi.stubGlobal('location', { reload });
  });
  afterEach(() => vi.unstubAllGlobals());

  const builds = fc.constantFrom('none', 'b1', 'b2');
  const events = fc.oneof(
    { weight: 4, arbitrary: fc.record({ type: fc.constant('diagnostics' as const), ok: fc.boolean(), build: fc.option(builds, { nil: undefined }) }) },
    { weight: 2, arbitrary: fc.record({ type: fc.constant('error' as const), forGood: fc.boolean() }) },
    fc.constant({ type: 'reload' as const }),
  );

  it('reloads for a good build other than its own, else shows the last status and whether the browser still tries to reach the server', () =>
    fc.assert(
      fc.property(builds, fc.array(events, { maxLength: 8 }), (own, script) => {
        reload.mockClear();
        const shown: LiveStatus[] = [];
        const stop = connectLive(page(JSON.stringify({ events: '/events', build: own })), (s) => shown.push(s));
        let last: LiveStatus = { ok: true, diagnostics: [] };
        for (const e of script) {
          const before = shown.length;
          if (e.type === 'diagnostics') last = { ok: e.ok, diagnostics: [], ...(e.build && { build: e.build }) };
          // A browser retries a lost connection, and closes one that something else answered.
          if (e.type === 'error') Source.latest.readyState = e.forGood ? Source.CLOSED : 0;
          Source.latest.dispatchEvent(e.type === 'diagnostics' ? new MessageEvent(e.type, { data: JSON.stringify(last) }) : new Event(e.type));
          const newer = e.type === 'diagnostics' && !!e.build && e.build !== 'none' && e.build !== own;
          if (e.type === 'reload' || newer) {
            expect(reload).toHaveBeenCalledOnce();
            expect(Source.latest.readyState).toBe(Source.CLOSED);
            expect(shown.length).toBe(before);
            return;
          }
          expect(reload).not.toHaveBeenCalled();
          expect(shown.slice(before)).toEqual([e.type === 'error' ? { ...last, disconnected: e.forGood ? 'for good' : 'retrying' } : last]);
          if (e.type === 'error' && e.forGood) return;
        }
        stop();
        expect(Source.latest.readyState).toBe(Source.CLOSED);
      }),
      { numRuns: 300 },
    ));
});
