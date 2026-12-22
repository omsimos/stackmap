import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildJsonSchema, renderSchemaDoc, validateDiagram, type Diagnostic } from '@stackmap/schema';

type Json = Record<string, unknown>;
type Path = (string | number)[];

const diagram = (): Json => ({
  kind: 'architecture',
  title: 'T',
  source: { url: 'https://g.com' },
  groups: [{ id: 'g', label: 'G' }],
  nodes: [
    { id: 'a', type: 'service', group: 'g', card: { title: 'A', rows: [{ label: 'l', value: 'v' }], stats: [{ value: '1', label: 'l' }] }, evidence: [{ file: 'a.ts' }] },
    { id: 'b', type: 'service', card: { title: 'B' } },
  ],
  edges: [{ id: 'ab', from: 'a', to: 'b' }],
  views: [{ id: 'v', label: 'V', nodes: ['a'] }],
  notes: [{ title: 'N', items: ['i'] }],
});
/** Every object of the diagram, by path. */
const PLACES: Path[] = [[], ['source'], ['groups', 0], ['nodes', 0], ['nodes', 1], ['nodes', 0, 'card'], ['nodes', 1, 'card'], ['nodes', 0, 'card', 'rows', 0], ['nodes', 0, 'evidence', 0], ['edges', 0], ['views', 0], ['notes', 0]];

const at = (root: Json, path: Path) => path.reduce<Json>((v, k) => (v as Record<string | number, Json>)[k]!, root);
const pointer = (path: Path) => path.map((k) => `/${k}`).join('');
const enclosing = (path: Path) => (typeof path.at(-1) === 'number' ? path.slice(0, -2) : path.slice(0, -1));
const unknownKeys = (root: Json) => validateDiagram(root).diagnostics.filter((d) => d.code === 'schema/unrecognized_keys');

type JsonSchema = { properties?: Record<string, JsonSchema>; items?: JsonSchema; type?: string };
const objects = (node: JsonSchema): JsonSchema[] => [...(node.properties ? [node] : []), ...Object.values(node.properties ?? {}).flatMap(objects), ...(node.items ? objects(node.items) : [])];
const KEYS = [...new Set(objects(buildJsonSchema() as JsonSchema).flatMap((o) => Object.keys(o.properties!)))];
const SYNONYMS = ['name', 'label', 'description', 'desc', 'icon', 'logo'];

const typo = fc.tuple(fc.constantFrom(...KEYS), fc.nat(), fc.constantFrom('', 'x', 's')).map(([key, i, c]) => key.slice(0, i % key.length) + c + key.slice((i % key.length) + 1));
const NAMES = [...new Set([...KEYS, ...SYNONYMS, 'x', 'constructor', 'toString', 'colour', 'position'])];
const key = fc.oneof(fc.constantFrom(...NAMES), { weight: 2, arbitrary: typo });

/** The diagram once an agent has done what `fix` says to the key it names, at `path`. */
function apply(fix: string, path: Path): Json {
  const root = diagram();
  const here = at(root, path);
  const [, action, name, target, as] = /^(rename|move|remove) "([^"]+)"(?: (?:to|into) "([^"]+)")?(?: as "([^"]+)")?/.exec(fix)!;
  if (action === 'rename') here[target!] = here[target!] ?? 'x';
  else if (action === 'move' && target) here[target] = { ...(here[target] as Json | undefined), [as ?? name!]: 'x' };
  else if (action === 'move') at(root, enclosing(path))[name!] = 'x';
  return root;
}

describe('fixes for a key the schema does not know', () => {
  const place = (path: Path, name: string) => {
    const root = diagram();
    const here = at(root, path);
    const known = Object.hasOwn(here, name);
    if (!known) Object.defineProperty(here, name, { value: 'x', enumerable: true, configurable: true, writable: true });
    return { path, name, root, known };
  };
  const placed = fc
    .tuple(fc.constantFrom(...PLACES), key)
    .map(([path, name]) => place(path, name))
    .filter(({ known }) => !known);
  const everyName = PLACES.flatMap((path) => NAMES.map((name) => place(path, name)).filter(({ known }) => !known));
  const fixesFor = (path: Path, name: string, found: Diagnostic[]) => found.find((d) => d.subject === pointer(path))!.allowedFixes.filter((f) => f.includes(`"${name}"`));

  it('leave no unknown key and no list turned into an object, whichever one is followed', async () => {
    await fc.assert(
      fc.property(placed, ({ path, name, root }) => {
        const found = unknownKeys(root);
        fc.pre(found.length > 0);
        const fixes = fixesFor(path, name, found);
        expect(fixes.length).toBeGreaterThan(0);
        for (const fix of fixes) {
          const after = validateDiagram(apply(fix, path)).diagnostics;
          expect(after.filter((d) => d.code === 'schema/unrecognized_keys'), fix).toEqual([]);
          expect(after.filter((d) => d.message.startsWith('Expected array, received object')), fix).toEqual([]);
        }
      }),
      { numRuns: everyName.length + 500, examples: everyName.map((p) => [p]) },
    );
  });

  it('keep the value of a key that has a place, or a common other name, on the card or its node', async () => {
    const home = fc.oneof(
      fc.tuple(fc.constantFrom(...SYNONYMS), fc.constantFrom<Path>(['nodes', 1, 'card'], ['nodes', 1])),
      fc.tuple(fc.constantFrom('subtitle', 'brand', 'rows', 'stats', 'title'), fc.constant<Path>(['nodes', 1])),
      fc.tuple(fc.constantFrom('evidence', 'type', 'group'), fc.constant<Path>(['nodes', 1, 'card'])),
    );
    await fc.assert(
      fc.property(home, ([name, path]) => {
        const root = diagram();
        at(root, path)[name] = 'x';
        expect(fixesFor(path, name, unknownKeys(root))[0]).toMatch(/^(rename|move) /);
      }),
    );
  });

  it('rename a key of four letters or fewer only to one a single edit away, unless it is a common other name', async () => {
    const oneEdit = (a: string, b: string) => {
      let i = 0;
      while (i < a.length && a[i] === b[i]) i++;
      return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
    };
    await fc.assert(
      fc.property(placed, ({ path, name, root }) => {
        fc.pre(name.length <= 4 && !SYNONYMS.includes(name));
        const found = unknownKeys(root);
        fc.pre(found.length > 0);
        for (const fix of fixesFor(path, name, found)) {
          const target = /^rename "[^"]+" to "([^"]+)"/.exec(fix)?.[1];
          if (target) expect(oneEdit(name.toLowerCase(), target.toLowerCase()), fix).toBe(true);
        }
      }),
      { numRuns: 500 },
    );
  });
});

describe('the skill’s schema reference', () => {
  it('has a row for every field of the schema', () => {
    const rows = new Set([...renderSchemaDoc().matchAll(/^\| `([^`]+)` \|/gm)].map(([, field]) => field));
    expect(KEYS.filter((field) => !rows.has(field))).toEqual([]);
  });
});
