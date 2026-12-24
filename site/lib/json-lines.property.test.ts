import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readSources } from './data/diagrams';
import { jsonOwners } from './json-lines';

const ARRAYS = { nodes: 'node', edges: 'edge', groups: 'group' } as const;

const text = fc.string({ unit: fc.constantFrom('a', ' ', '"', '\\', '{', '}', '[', ']', ':', ',', '\n', '"id": "x"'), maxLength: 8 });
const id = fc.string({ unit: fc.constantFrom('a', 'b', '1', '-', '_'), minLength: 1, maxLength: 4 });
const item = fc.record({ before: fc.option(text, { nil: undefined }), card: fc.record({ title: text, nodes: fc.array(fc.record({ id }), { maxLength: 2 }) }), pretty: fc.boolean(), sameLine: fc.boolean() });
const items = fc.uniqueArray(fc.tuple(id, item), { selector: ([i]) => i, maxLength: 4 });
const diagram = fc.record({ title: text, nodes: items, edges: items, groups: items, views: items });

/** Prints a diagram in a random layout, keeping which objects each line holds. */
function print(d: { title: string } & Record<'nodes' | 'edges' | 'groups' | 'views', [string, { before?: string; card: object; pretty: boolean; sameLine: boolean }][]>) {
  let code = '';
  const holds: Set<string>[] = [new Set()];
  const emit = (part: string, owner?: string) => {
    code += part;
    part.split('\n').forEach((_, i) => {
      if (i) holds.push(new Set());
      if (owner) holds.at(-1)!.add(owner);
    });
  };
  emit(`{\n  "title": ${JSON.stringify(d.title)}`);
  for (const array of ['nodes', 'views', 'edges', 'groups'] as const) {
    emit(`,\n  "${array}": [`);
    d[array].forEach(([itemId, { before, card, pretty, sameLine }], i) => {
      if (i) emit(',');
      emit(sameLine ? ' ' : '\n    ');
      emit(JSON.stringify({ before, id: itemId, card }, null, pretty ? 2 : undefined), array === 'views' ? undefined : `${ARRAYS[array]}:${itemId}`);
    });
    emit(']');
  }
  emit('\n}');
  return { code, owners: holds.map((s) => (s.size === 1 ? [...s][0]! : null)) };
}

describe('jsonOwners', () => {
  it('gives a line to the one node, edge or group on it, and to nobody when it holds none or several', async () => {
    await fc.assert(
      fc.property(diagram, (d) => {
        const { code, owners } = print(d);
        expect(JSON.parse(code)).toMatchObject({ title: d.title });
        expect(jsonOwners(code)).toEqual(owners);
      }),
      { numRuns: 300 },
    );
  });

  it('finds every node, edge and group of the diagrams the docs print', () => {
    const { skill, quickStart } = readSources();
    for (const code of [...Object.values(skill), quickStart]) {
      const d = JSON.parse(code) as Record<keyof typeof ARRAYS, { id: string }[] | undefined>;
      const all = Object.entries(ARRAYS).flatMap(([array, kind]) => (d[array as keyof typeof ARRAYS] ?? []).map((o) => `${kind}:${o.id}`));
      expect([...new Set(jsonOwners(code).filter((o) => o !== null))].sort()).toEqual(all.sort());
    }
  });
});
