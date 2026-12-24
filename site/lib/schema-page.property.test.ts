import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { schemaReference, type SchemaField, type SchemaSection } from './data/schema-ref';
import { fieldWords, notePieces, PLACEMENTS, searchFields, type Piece } from './schema-page';

const written = (pieces: Piece[]) => pieces.map((p) => ('code' in p ? `\`${p.code}\`` : 'link' in p ? `[${p.link}]` : p.text)).join('');
const withoutTargets = (notes: string) => notes.replace(/\]\(#[^)]+\)/g, ']');

const plain = fc.string({ unit: fc.constantFrom('a', 'e', 'Z', '1', ' ', '.', ',', '≥', '('), minLength: 1, maxLength: 12 });
const breaksOff = (span: string) => span.includes('. ');
/** Names, values and commands: the schema writes no span with a sentence break in it. */
const code = fc
  .string({ unit: fc.constantFrom('a', '.', ' ', '[', '\\', '#'), minLength: 1, maxLength: 5 })
  .filter((c) => !breaksOff(`${c} `))
  .map((c) => `\`${c}\``);
const section = fc.constantFrom(...Object.keys(PLACEMENTS));
const link = section.map((s) => `[${s}](#${s.replace(/[^a-z0-9]+/gi, '').toLowerCase()})`);
const notes = fc.array(fc.oneof(plain, code, link), { minLength: 1, maxLength: 6 }).map((parts) => parts.join(''));

const field = fc.record({ key: fc.constantFrom('id', 'icon', 'label'), type: fc.constantFrom('string', 'enum'), required: fc.boolean(), notes: fc.constantFrom('id', 'at most 40 characters') });
const sections: fc.Arbitrary<SchemaSection[]> = fc.uniqueArray(fc.record({ name: fc.oneof(section, fc.constant('unplaced')), fields: fc.array(field, { maxLength: 4 }) }), { selector: (s) => s.name });

const real = schemaReference().flatMap((s) => s.fields);
const anchors = new Set(Object.values(PLACEMENTS).map((p) => p.anchor));

describe('notePieces', () => {
  it('keeps every word of a note, changing only the case a sentence starts with', async () => {
    const keeps = (f: SchemaField) => {
      expect(written(notePieces(f)).toLowerCase()).toBe(withoutTargets(f.notes).toLowerCase());
    };
    for (const f of real) {
      expect([...f.notes.matchAll(/`([^`]*)`/g)].filter((m) => breaksOff(m[1]!)), f.key).toEqual([]);
      keeps(f);
    }
    await fc.assert(
      fc.property(notes, (n) => {
        keeps({ key: 'x', type: 'string', required: false, notes: n });
      }),
    );
  });

  it('sends each link to a section the page has', () => {
    for (const f of real) {
      for (const p of notePieces(f)) if ('link' in p) expect(anchors.has(p.href.slice(1)), `${f.key} ${p.href}`).toBe(true);
    }
  });
});

describe('searchFields', () => {
  it('lists each placed field once per section of the page, and leaves none out', async () => {
    await fc.assert(
      fc.property(sections, (all) => {
        const rows = searchFields(all).map(({ field: f, place }) => `${place.anchor} ${fieldWords(f)}`);
        const placed = all.flatMap((s) => (PLACEMENTS[s.name] ? s.fields.map((f) => `${PLACEMENTS[s.name]!.anchor} ${fieldWords(f)}`) : []));
        expect(rows).toHaveLength(new Set(rows).size);
        expect(new Set(rows)).toEqual(new Set(placed));
      }),
    );
  });
});
