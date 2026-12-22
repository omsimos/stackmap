import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_ELEMENT_ID, readEmbeddedDiagram } from './data';
import { LIVE_ELEMENT_ID, readLiveConfig } from './live';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the page Export saves', () => {
  it('opens the same diagram, and never looks for a server', () =>
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), fc.boolean(), async (title, live) => {
        const block = (id: string, value: unknown) => `<script type="application/json" id="${id}">${JSON.stringify(value).replaceAll('<', '\\u003c')}</script>`;
        document.body.innerHTML = `<div id="root"></div>${block(DATA_ELEMENT_ID, { draft: { title } })}${live ? block(LIVE_ELEMENT_ID, { events: '/events', build: 'b' }) : ''}`;
        vi.resetModules();
        const { standalonePage } = await import('./standalone');
        const saved = new DOMParser().parseFromString(standalonePage!, 'text/html');
        expect(readEmbeddedDiagram(saved)).toEqual({ draft: { title } });
        expect(readLiveConfig(saved)).toBeNull();
        expect(readLiveConfig(document) !== null).toBe(live);
      }),
    ));
});
