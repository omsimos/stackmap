import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupOf, search, type EntryKind, type SearchEntry } from './search';

const word = fc.constantFrom('serve', 'brand', 'card', 'cards', 'title', 'port', 'live', 'Node');
const phrase = fc.array(word, { minLength: 1, maxLength: 3 }).map((w) => w.join(' '));
const kinds: EntryKind[] = ['page', 'section', 'example', 'command', 'key', 'field', 'code'];
const entry: fc.Arbitrary<SearchEntry> = fc.record(
  { title: phrase, context: fc.tuple(fc.constantFrom('Schema', 'The CLI', 'Examples'), fc.option(phrase)).map(([page, where]) => (where ? `${page} · ${where}` : page)), href: fc.constant('/x'), kind: fc.constantFrom(...kinds), words: phrase, suggested: fc.constant(true as const) },
  { requiredKeys: ['title', 'context', 'href', 'kind', 'words'] },
);
const index = fc.array(entry, { maxLength: 40, size: 'max' });
const query = fc.oneof(phrase, fc.string({ unit: fc.constantFrom('s', 'e', 'r', 'v', 'c', 'a', ' '), minLength: 1, maxLength: 5 }).filter((q) => q.trim() !== ''));

/** What a reader can expect an entry to answer to: a field only by its own name and notes. */
const answersTo = (e: SearchEntry, w: string) => [e.title, e.words, ...(e.kind === 'field' ? [] : [e.context])].some((t) => t.toLowerCase().includes(w));
/** How close a title is to the query: the query itself, starting with it, holding it, or none of these. */
const closeness = (e: SearchEntry, q: string) => {
  const at = e.title.toLowerCase().indexOf(q.toLowerCase());
  return e.title.length === q.length && at === 0 ? 0 : at === 0 ? 1 : at > 0 ? 2 : 3;
};
const wordsOf = (q: string) => q.toLowerCase().split(' ').filter(Boolean);

describe('docs search', () => {
  it('returns entries of the index, none twice, that answer to every word', async () => {
    await fc.assert(
      fc.property(index, query, (all, q) => {
        const results = search(all, q);
        expect(new Set(results).size).toBe(results.length);
        for (const e of results) {
          expect(all).toContain(e);
          for (const w of wordsOf(q)) expect(answersTo(e, w), `${w} in ${JSON.stringify(e)}`).toBe(true);
        }
      }),
    );
  });

  it('shows twelve results, or every entry that answers when there are fewer', async () => {
    await fc.assert(
      fc.property(index, query, (all, q) => {
        const answering = all.filter((e) => wordsOf(q).every((w) => answersTo(e, w)));
        expect(search(all, q)).toHaveLength(Math.min(12, answering.length));
      }),
    );
  });

  it('puts an entry titled exactly as typed first', async () => {
    await fc.assert(
      fc.property(index, phrase, (all, q) => {
        fc.pre(all.some((e) => e.title.toLowerCase() === q.toLowerCase()));
        expect(search(all, q)[0]!.title.toLowerCase()).toBe(q.toLowerCase());
      }),
    );
  });

  it('orders each page’s results, and the pages by their best, by closeness, then kind, then index order', async () => {
    await fc.assert(
      fc.property(index, phrase, (all, q) => {
        const results = search(all, q);
        const before = (a: SearchEntry, b: SearchEntry) =>
          closeness(a, q) - closeness(b, q) || kinds.indexOf(a.kind) - kinds.indexOf(b.kind) || all.indexOf(a) - all.indexOf(b);
        const best = results.filter((e, i) => i === 0 || groupOf(e) !== groupOf(results[i - 1]!));
        for (const run of [best, ...best.map((b) => results.filter((e) => groupOf(e) === groupOf(b)))]) {
          run.slice(1).forEach((e, i) => expect(before(run[i]!, e), `${run[i]!.title} before ${e.title}`).toBeLessThan(0));
        }
      }),
    );
  });

  it('keeps each page’s results together under one heading', async () => {
    await fc.assert(
      fc.property(index, query, (all, q) => {
        const headings = search(all, q).map(groupOf);
        const runs = headings.filter((g, i) => g !== headings[i - 1]);
        expect(new Set(runs).size).toBe(runs.length);
      }),
    );
  });

  it('ignores case and extra space, in the query and in the titles', async () => {
    const gap = fc.constantFrom(' ', '  ', ' \t ');
    await fc.assert(
      fc.property(index, query, gap, gap, (all, q, inTitles, inQuery) => {
        const wide = all.map((e) => ({ ...e, title: e.title.replaceAll(' ', inTitles) }));
        const found = search(wide, `  ${q.toUpperCase().replaceAll(' ', inQuery)} `);
        expect(found.map((e) => wide.indexOf(e))).toEqual(search(all, q).map((e) => all.indexOf(e)));
      }),
      { numRuns: 500 },
    );
  });

  it('offers suggestions, at most eight and in index order, until something is typed', async () => {
    await fc.assert(
      fc.property(index, fc.constantFrom('', ' ', '\t  '), (all, blank) => {
        expect(search(all, blank)).toEqual(all.filter((e) => e.suggested).slice(0, 8));
      }),
    );
  });
});
