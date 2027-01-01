import type { DiagramDraft } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { LIMITS, validateDiagram, type Diagnostic } from '../src/index';
import { applyFix, leavesChoice, pathOf, valueAt } from './apply-fix';
import { draftOf, edited, mixedUp, nearlyValid, places } from './arbitraries';

const input = fc.oneof(nearlyValid, draftOf(), mixedUp);

/** What is wrong and where, one entry per finding. Both by position and by the ids on the way, since taking a fix can change either. */
function findings(value: unknown) {
  return validateDiagram(value).diagnostics.flatMap((d) => {
    const path = pathOf(d.subject);
    const names = path.map((k, i) => {
      const item = typeof k === 'number' ? valueAt(value, path.slice(0, i + 1)) : k;
      return typeof item === 'string' ? item : ((item as { id?: string } | undefined)?.id ?? (typeof k === 'number' ? '#' : k));
    });
    // A member two phases list is as much the other's: either may come first.
    if (d.code === 'semantics/phase-overlap' && path.length > 2) names[1] = '#';
    const at = (key: string) => ({ ...d, path, byId: [d.code, key, ...names].join(' '), byPlace: [d.code, key, ...path].join(' ') });
    if (d.code !== 'schema/unrecognized_keys') return [at('')];
    const about = (key: string) => {
      const starts = [`remove "${key}" (`, `rename "${key}" to "`, `move "${key}" into "`, `move "${key}" up to `];
      return d.allowedFixes.filter((f) => f === `remove "${key}"` || starts.some((start) => f.startsWith(start)));
    };
    return (d.evidence.keys as string[]).map((key) => ({ ...at(key), allowedFixes: about(key) }));
  });
}
type Finding = ReturnType<typeof findings>[number];

/** A group that only held an empty one is empty in its turn, and gathering one band can part another that shares a message. */
const REVEALS = new Set(['remove the group', 'reorder the messages so the band is contiguous']);
const everyId = (value: unknown) => places(value).flatMap((p) => (p.path.at(-1) === 'id' ? [p.value] : []));

interface Before {
  value: unknown;
  found: Finding[];
  taken: Set<string>;
  ids: unknown[];
}
const stateOf = (value: unknown): Before => {
  const found = findings(value);
  return { value, found, taken: new Set(found.map((d) => d.byPlace)), ids: everyId(value) };
};

/** What is wrong with `after`, reached by taking `fix` for `finding`: the finding itself, or what the fix brought with it. */
function trouble({ value, found: before, taken, ids }: Before, finding: Finding, fix: string, after: unknown): string[] {
  const left = findings(after);
  const times = (ds: Finding[], { byId }: Finding) => ds.filter((d) => d.byId === byId).length;
  const idAt = ({ path }: Finding) => ids.filter((id) => id === valueAt(value, [...path.slice(0, 2), 'id']));
  // While the schema rejects a diagram the later rules say nothing, so what they find then was there all along,
  // unless it is about the very value the fix proposed.
  const unread = before.some((d) => d.code.startsWith('schema/'));
  const proposed = fix.startsWith('use one of') || (fix.startsWith('use a lowercase id') && ids.includes(finding.evidence.received));
  // A list or an object that moves is read only once it is in place.
  const movedTo = /^(?:move|rename) "/.test(fix) ? [...fix.matchAll(/"(\w+)"/g)].map((m) => m[1]!) : [];
  const brought = left.filter((d) => {
    if (taken.has(d.byPlace) || times(left, d) <= times(before, d)) return false;
    if (movedTo.some((k) => d.path.includes(k) && (d.path.at(-1) !== k || d.code === 'schema/unrecognized_keys'))) return false;
    if (unread && !d.code.startsWith('schema/')) return proposed && d.severity === 'error' && d.subject === finding.subject;
    // With one of two that share an id gone, a phase that lists the id means the other.
    if (d.path[0] === 'phases' && /remove the|merge|describe the loop/.test(fix) && idAt(finding).length > 1) return false;
    // What started a span is gone, so a second edge to it counts, and may lead back.
    if (d.code === 'semantics/span-parent' && /^remove the edge|^use "/.test(fix)) return false;
    // An error on the same item kept this from being looked for.
    if (d.severity === 'warning' && before.some((b) => b.severity === 'error' && b.subject === d.subject)) return false;
    return d.severity === 'error' || (d.code === finding.code && !REVEALS.has(fix));
  });
  const cleared = times(left, finding) < times(before, finding) || left.every((d) => d.byPlace !== finding.byPlace);
  return [...(cleared ? [] : [`still there: ${finding.byId}`]), ...brought.map((d) => `new: ${d.code} at ${d.subject}: ${d.message}`)];
}

function expectFixesToWork(value: unknown, family: string) {
  const before = stateOf(value);
  const each = new Map(before.found.filter((d) => d.code.startsWith(family)).map((d) => [d.byId, d]));
  for (const finding of each.values()) {
    expect(finding.allowedFixes, finding.byId).not.toEqual([]);
    for (const fix of finding.allowedFixes) {
      const outcomes = applyFix(value, finding, fix)?.map((after) => trouble(before, finding, fix, after));
      if (!outcomes) continue;
      const works = leavesChoice(fix) ? outcomes.some((t) => !t.length) : outcomes.every((t) => !t.length);
      expect(works, `${finding.byId}: ${fix}\n${outcomes.flat().join('\n')}`).toBe(true);
    }
  }
}

describe('taking a suggested fix as written clears its finding and brings no new error', () => {
  it.each(['schema/', 'refs/', 'semantics/', 'card-fit/'])('%s', async (family) => {
    await fc.assert(
      fc.property(family === 'schema/' ? nearlyValid : input, (value) => expectFixesToWork(value, family)),
      { numRuns: 400 },
    );
  });
});

const step = (id: string, rest: object = {}) => ({ id, type: 'service', card: { title: id }, ...rest });
it('a message that shares its id with an earlier one is not offered to a phase that covers only the later', () => {
  const edges = ['twice', 'before', 'first', 'twice', 'last'].map((id) => ({ id, from: 'a', to: 'b' }));
  expectFixesToWork({ kind: 'sequence', title: 't', nodes: [step('a'), step('b')], edges, phases: [{ id: 'p', label: 'p', edges: ['first', 'last'] }] }, 'semantics/phase-gap');
});

it('an empty list of lanes is one finding, not one more for each node that names a lane', () => {
  const d = { kind: 'workflow', title: 't', lanes: [], nodes: [step('a', { lane: 'l' }), step('b')], edges: [{ id: 'e', from: 'a', to: 'b' }] };
  expect(findings(d).filter((x) => x.severity === 'error').map((x) => x.code)).toEqual(['semantics/missing-lanes']);
  expectFixesToWork(d, 'refs/');
});

const many = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
const base = { kind: 'architecture', title: 't', nodes: [step('a'), step('b')], edges: [{ id: 'e', from: 'a', to: 'b' }] };
it.each<[string, string, object]>([
  ['nodes', 'refs/', { nodes: many(LIMITS.nodes, (i) => step(`n${i}`)), edges: [{ id: 'e', from: 'n0', to: 'nowhere' }] }],
  ['nodes in lanes', 'refs/', { kind: 'workflow', lanes: [{ id: 'l', label: 'l' }], nodes: many(LIMITS.laneNodes, (i) => step(`n${i}`, { lane: 'l' })), edges: [{ id: 'e', from: 'n0', to: 'nowhere' }] }],
  ['groups', 'refs/', { groups: many(LIMITS.groups, (i) => ({ id: `g${i}`, label: 'g' })), nodes: [step('a', { group: 'nowhere' })], edges: [] }],
  ['lanes', 'refs/', { kind: 'workflow', lanes: many(LIMITS.lanes, (i) => ({ id: `l${i}`, label: 'l' })), nodes: [step('a', { lane: 'nowhere' }), step('b', { lane: 'l0' })] }],
  ['edges, with a node to connect', 'semantics/orphan-node', { nodes: [step('a'), step('b'), step('c')], edges: many(LIMITS.edges, (i) => ({ id: `e${i}`, from: 'a', to: 'b' })) }],
  ['edges, with a reply to nothing', 'semantics/unmatched-return', { kind: 'sequence', edges: many(LIMITS.edges, (i) => ({ id: `e${i}`, from: 'a', to: 'b', ...(i ? {} : { kind: 'return' }) })) }],
])('at its limit of %s, a diagram is not told to add one more', (_, family, rest) => {
  const full = { ...base, ...rest };
  expect(findings(full).some((d) => d.code.startsWith(family))).toBe(true);
  expectFixesToWork(full, family);
});

/** Every way of taking every fix `asks` picks, with the findings left. */
function* taken(value: unknown, asks: (d: Diagnostic, fix: string) => boolean) {
  for (const finding of validateDiagram(value).diagnostics)
    for (const fix of finding.allowedFixes.filter((f) => asks(finding, f)))
      for (const after of applyFix(value, finding, fix) ?? []) yield { finding, fix, after, left: validateDiagram(after).diagnostics };
}

it('a line number that is none is told what to be', async () => {
  const line = fc.oneof(fc.integer({ max: 0 }), fc.integer({ min: -9999, max: 9999 }).map((n) => n / 10), fc.double({ noNaN: true, noDefaultInfinity: true }), fc.constantFrom<unknown>(0, 1.5, 1e20, -1e20, '12', null));
  await fc.assert(
    fc.property(line, (value) => {
      const d = { kind: 'architecture', title: 't', nodes: [{ id: 'a', type: 'service', card: { title: 'a' }, evidence: [{ file: 'src/api.ts', line: value }] }], edges: [] };
      for (const { fix, left } of taken(d, (x) => x.subject === '/nodes/0/evidence/0/line')) expect(left, `${String(value)}: ${fix}`).toEqual([]);
    }),
  );
});

it('a text cut as suggested fits, and with one more visible character would not', async () => {
  await fc.assert(
    fc.property(draftOf(), (d) => {
      for (const { finding, after, left } of taken(d, (_f, fix) => fix.startsWith('shorten to at most '))) {
        const overflows = (ds: Diagnostic[]) => ds.some((x) => x.code === 'card-fit/overflow' && x.subject === finding.subject);
        expect(overflows(left), finding.subject).toBe(false);
        const { text, maxChars } = finding.evidence as { text: string; maxChars: number };
        const chars = [...text];
        const next = chars.findIndex((c, i) => i >= maxChars && c !== ' ');
        expect(overflows(validateDiagram(edited(after, pathOf(finding.subject), chars.slice(0, next + 1).join(''))).diagnostics), finding.subject).toBe(true);
      }
    }),
    { numRuns: 300 },
  );
});

it('a row label crowded out by its value is offered the value’s room, and fits in it', async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 1, max: 28 }), fc.integer({ min: 1, max: 60 }), fc.boolean(), (label, value, mono) => {
      const rows = [{ label: 'a'.repeat(label), value: 'v'.repeat(value), mono }];
      const d = { kind: 'architecture', title: 't', nodes: [{ id: 'n', type: 'service', card: { title: 'n', rows } }], edges: [] };
      const atLabel = (v: unknown) => validateDiagram(v).diagnostics.filter((x) => x.subject === '/nodes/0/card/rows/0/label');
      const besideShortValue = atLabel(edited(d, ['nodes', 0, 'card', 'rows', 0, 'value'], 'v'));
      const offered = [...taken(d, (x, fix) => x.subject.endsWith('/label') && fix.includes('/nodes/0/card/rows/0/value'))];
      expect(offered).toHaveLength(besideShortValue.length ? 0 : atLabel(d).length);
      for (const { after } of offered) expect(atLabel(after)).toEqual([]);
    }),
  );
});

describe('a key an object does not take', () => {
  const sound = draftOf().filter((d) => validateDiagram(d).diagram !== undefined);
  const key = fc.oneof(
    fc.constantFrom('name', 'label', 'title', 'description', 'desc', 'icon', 'logo', 'brand', 'subtitle', 'text', 'url', 'href', 'kind', 'tag', 'cta', 'evidence', 'evidnce', 'nots', 'items', 'left', 'file'),
    fc.constantFrom(...Object.getOwnPropertyNames(Object.prototype).filter((k) => k !== '__proto__')),
    fc.stringMatching(/^[a-z]{1,8}$/),
  );
  /** A sound diagram with one such key on one of its objects. */
  const stray = fc
    .tuple(sound, fc.nat(), key)
    .map(([d, at, k]) => {
      const objects = places(d).filter(({ value }) => value !== null && typeof value === 'object' && !Array.isArray(value) && !Object.hasOwn(value, k));
      return edited(d, [...objects[at % objects.length]!.path, k], 'x');
    })
    .filter((v) => validateDiagram(v).diagnostics.some((d) => d.code === 'schema/unrecognized_keys'));

  it('is renamed or moved only to where it is known, or removed', async () => {
    await fc.assert(
      fc.property(stray, (value) => expectFixesToWork(value, 'schema/unrecognized_keys')),
      { numRuns: 400 },
    );
  });

  it('is never dropped without a word when an object inside or around takes it', async () => {
    await fc.assert(
      fc.property(sound, fc.nat(), fc.constantFrom('evidence', 'brand', 'subtitle', 'title'), (d, at, k) => {
        const i = at % d.nodes.length;
        const [path, value] = k === 'evidence' ? [['nodes', i, 'card', k], [{ file: 'src/api.ts' }]] : [['nodes', i, k], 'x'];
        const [finding] = validateDiagram(edited(edited(d, ['nodes', i, 'evidence'], undefined), path, value)).diagnostics;
        expect(finding!.allowedFixes[0]).toBe(k === 'evidence' ? 'move "evidence" up to the enclosing object' : `move "${k}" into "card"`);
      }),
    );
  });
});

it('white space a card collapses changes no finding about what fits', async () => {
  const fits = (d: DiagramDraft) =>
    validateDiagram(d)
      .diagnostics.filter((x) => x.code === 'card-fit/overflow')
      .map(({ subject, evidence }) => ({ subject, width: evidence.width, maxChars: evidence.maxChars }));
  const pad = fc.string({ unit: fc.constantFrom(' ', '\t', '\n'), minLength: 1, maxLength: 20 });
  await fc.assert(
    fc.property(draftOf(), fc.array(pad, { minLength: 3, maxLength: 3 }), (d, [before, between, after]) => {
      const texts = places(d).filter(({ path, value }) => path.includes('card') && typeof value === 'string' && !['brand', 'href', 'icon'].includes(String(path.at(-1))));
      const padded = texts.reduce<unknown>((v, { path, value }) => edited(v, path, before + (value as string).replaceAll(' ', between!) + after), d);
      expect(fits(padded as DiagramDraft)).toEqual(fits(d));
    }),
  );
});

it('renaming every duplicate as suggested leaves every id unique', async () => {
  const twice = fc.tuple(draftOf(), fc.array(fc.constantFrom('a', 'a-2', 'a-3', 'b'), { minLength: 6, maxLength: 6 })).map(([d, ids]): DiagramDraft => ({ ...d, nodes: d.nodes.map((n, i) => ({ ...n, id: ids[i]! })) }));
  await fc.assert(
    fc.property(twice, (d) => {
      const renamed = validateDiagram(d)
        .diagnostics.filter((x) => x.code === 'semantics/duplicate-id' && x.subject.startsWith('/nodes'))
        .reduce<unknown>((v, x) => applyFix(v, x, x.allowedFixes[0]!)![0], d) as DiagramDraft;
      expect(new Set(renamed.nodes.map((n) => n.id)).size).toBe(d.nodes.length);
    }),
  );
});
