import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LaidOutDiagram } from '@stackmap/core';
import { commerceApi } from '@stackmap/core/samples';
import { BRANDS_BLOCK_ID, embedDiagram, EMPTY_DATA_BLOCK } from '../src/embed';
import { markup } from './arbitraries';

const SLUGS = ['postgresql', 'redis', 'nginx', 'constructor', 'toString'];
const EMPTY_TITLE = '<title>stackmap</title>';

const diagram = fc
  .record({ title: markup, label: markup, note: markup, brands: fc.array(fc.option(fc.constantFrom(...SLUGS), { nil: undefined }), { minLength: 1, maxLength: 4 }) })
  .map(
    ({ title, label, note, brands }): LaidOutDiagram => ({
      draft: {
        ...commerceApi,
        title,
        nodes: brands.map((brand, i) => ({ id: `n${i}`, type: 'service', card: { title: label, brand } })),
        edges: [],
        notes: [{ title: note, items: [label] }],
      },
      nodes: {},
      groups: {},
      edges: {},
      bounds: { width: 0, height: 0 },
    }),
  );

/** A viewer build: its bundle holds the same tags as strings, before or after the data block. */
const template = fc
  .record({ available: fc.subarray(SLUGS), early: fc.constantFrom('', '"<title>x</title>"', '"</head>"'), late: fc.constantFrom('', '"<title>y</title>"', '"$&"') })
  .map(({ available, early, late }) => {
    const brands = Object.fromEntries(available.map((slug) => [slug, { title: slug, path: 'M1<2' }]));
    const brandsBlock = `<script type="application/json" id="${BRANDS_BLOCK_ID}">${JSON.stringify(brands).replaceAll('<', '\\u003c')}</script>`;
    return {
      available,
      brandsBlock,
      html: `<!doctype html><html><head>${EMPTY_TITLE}</head><body><script>${early}</script>${EMPTY_DATA_BLOCK}<script>${late}</script>${brandsBlock}</body></html>`,
    };
  });

/** Script elements as an HTML parser splits them: each ends at the first `</script`, whatever it holds. */
const scripts = (html: string) => [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script/gi)].map((m) => ({ attributes: m[1]!, body: m[2]! }));
const block = (html: string, id: string) => scripts(html).find((s) => s.attributes.includes(`id="${id}"`))!.body;
const asJson = (value: unknown) => JSON.parse(JSON.stringify(value));
const unescapeHtml = (s: string) => s.replaceAll('&quot;', '"').replaceAll('&gt;', '>').replaceAll('&lt;', '<').replaceAll('&amp;', '&');

describe('embedDiagram', () => {
  it('gives the viewer back exactly the diagram, whatever its text holds', async () => {
    await fc.assert(
      fc.property(template, diagram, ({ html: from }, d) => {
        const html = embedDiagram(from, d);
        expect(JSON.parse(block(html, 'stackmap-data'))).toEqual(asJson(d));
        expect(scripts(html)).toHaveLength(scripts(from).length);
        expect(block(html, 'stackmap-data')).not.toMatch(/<|\u2028|\u2029/);
      }),
    );
  });

  it('changes nothing in the template but the page title, the data block and the brand marks', async () => {
    await fc.assert(
      fc.property(template, diagram, ({ html: from, brandsBlock }, d) => {
        const html = embedDiagram(from, d);
        const title = /<title>([^<]*)<\/title>/.exec(html)!;
        expect(unescapeHtml(title[1]!)).toBe(`${d.draft.title} · stackmap`);
        const [head, rest] = [html.slice(0, title.index), html.slice(title.index + title[0].length)];
        const [data, brands] = [block(html, 'stackmap-data'), block(html, BRANDS_BLOCK_ID)];
        const restored = [head, EMPTY_TITLE, ...rest.split(data).slice(0, 1), ...rest.split(data).slice(1)].join('');
        const at = restored.lastIndexOf(brands);
        expect(restored.slice(0, at) + brandsBlock.slice(brandsBlock.indexOf('>') + 1, brandsBlock.lastIndexOf('</script>')) + restored.slice(at + brands.length)).toBe(from);
      }),
    );
  });

  it('keeps a brand mark exactly when a card uses it', async () => {
    await fc.assert(
      fc.property(template, diagram, ({ html: from, available }, d) => {
        const used = new Set(d.draft.nodes.map((n) => n.card.brand));
        expect(Object.keys(JSON.parse(block(embedDiagram(from, d), BRANDS_BLOCK_ID))).sort()).toEqual(available.filter((slug) => used.has(slug)).sort());
      }),
    );
  });
});
