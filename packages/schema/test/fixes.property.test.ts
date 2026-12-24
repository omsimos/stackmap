import type { DiagramDraft } from '@stackmap/core';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { validateDiagram, type Diagnostic } from '../src/index';
import { applyFix } from './apply-fix';
import { draftOf, edited, nearlyValid, places } from './arbitraries';

const input = fc.oneof(nearlyValid, draftOf());

/** Every way of taking every fix `asks` picks, for the first finding of each code, with the findings before and after. */
function* outcomes(value: unknown, asks: (d: Diagnostic, fix: string) => boolean) {
  const before = validateDiagram(value).diagnostics;
  for (const finding of before.filter((d, i) => before.findIndex((x) => x.code === d.code) === i))
    for (const fix of finding.allowedFixes.filter((f) => asks(finding, f)))
      for (const after of applyFix(value, finding, fix) ?? []) yield { finding, fix, before, after, left: validateDiagram(after).diagnostics };
}
const count = (ds: Diagnostic[], code: string) => ds.filter((d) => d.code === code).length;

describe('taking a suggested fix clears the finding it came with', () => {
  it('a value the schema rejects', async () => {
    await fc.assert(
      fc.property(input, (value) => {
        for (const { finding, fix, left } of outcomes(value, (d) => d.code.startsWith('schema/') && d.code !== 'schema/unrecognized_keys'))
          expect(left.filter((d) => d.code === finding.code && d.subject === finding.subject), fix).toEqual([]);
      }),
      { numRuns: 400 },
    );
  });

  it('a line number that is none', async () => {
    const line = fc.oneof(fc.integer({ max: 0 }), fc.integer({ min: -9999, max: 9999 }).map((n) => n / 10), fc.double({ min: Number.MIN_SAFE_INTEGER, noNaN: true, noDefaultInfinity: true }), fc.constantFrom<unknown>(0, 1.5, 1e20, '12', null));
    await fc.assert(
      fc.property(line, (value) => {
        const d = { kind: 'architecture', title: 't', nodes: [{ id: 'a', type: 'service', card: { title: 'a' }, evidence: [{ file: 'src/api.ts', line: value }] }], edges: [] };
        for (const { fix, left } of outcomes(d, (x) => x.subject === '/nodes/0/evidence/0/line')) expect(left, `${String(value)}: ${fix}`).toEqual([]);
      }),
    );
  });

  it('a reference to nothing, a cycle of groups or an unknown brand', async () => {
    await fc.assert(
      fc.property(input, (value) => {
        for (const { finding, fix, before, left } of outcomes(value, (d) => d.code.startsWith('refs/'))) expect(count(left, finding.code), fix).toBeLessThan(count(before, finding.code));
      }),
      { numRuns: 300 },
    );
  });

  // Emptying a group or lane, or phasing an edge's source, can move these findings elsewhere instead.
  const MOVES = new Set(['semantics/empty-group', 'semantics/empty-lane', 'semantics/phase-order']);
  const startsLater = (fix: string) => fix.startsWith('list only messages after ');
  it('a diagram that says something twice, nothing, or what its kind cannot show', async () => {
    await fc.assert(
      fc.property(input, (value) => {
        for (const { finding, fix, before, left } of outcomes(value, (d, fix) => d.code.startsWith('semantics/') && !MOVES.has(d.code) && !startsLater(fix)))
          expect(count(left, finding.code), `${finding.code}: ${fix}`).toBeLessThan(count(before, finding.code));
      }),
      { numRuns: 300 },
    );
  });

  it('a time band that starts before the last one ends', async () => {
    await fc.assert(
      fc.property(draftOf(['sequence']), (d) => {
        for (const { finding, fix, left } of outcomes(d, (_d, f) => startsLater(f))) expect(left.filter((x) => x.code === finding.code && x.subject === finding.subject), fix).toEqual([]);
      }),
      { numRuns: 300 },
    );
  });

  it('a text too wide for its slot, which one more visible character would not have', async () => {
    await fc.assert(
      fc.property(draftOf(), (d) => {
        for (const { finding, after, left } of outcomes(d, (_f, fix) => fix.startsWith('shorten to at most '))) {
          const overflows = (ds: Diagnostic[]) => ds.some((x) => x.code === 'card-fit/overflow' && x.subject === finding.subject);
          expect(overflows(left), finding.subject).toBe(false);
          const { text, maxChars } = finding.evidence as { text: string; maxChars: number };
          const path = finding.subject.split('/').slice(1).map((k) => (/^\d+$/.test(k) ? Number(k) : k));
          const chars = [...text];
          const next = chars.findIndex((c, i) => i >= maxChars && c !== ' ');
          expect(overflows(validateDiagram(edited(after, path, chars.slice(0, next + 1).join(''))).diagnostics), finding.subject).toBe(true);
        }
      }),
      { numRuns: 300 },
    );
  });
});

it('a row label crowded out by its value is offered the value’s room, and fits in it', async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 1, max: 28 }), fc.integer({ min: 1, max: 60 }), fc.boolean(), (label, value, mono) => {
      const rows = [{ label: 'a'.repeat(label), value: 'v'.repeat(value), mono }];
      const d = { kind: 'architecture', title: 't', nodes: [{ id: 'n', type: 'service', card: { title: 'n', rows } }], edges: [] };
      const atLabel = (ds: Diagnostic[]) => ds.filter((x) => x.subject === '/nodes/0/card/rows/0/label');
      const taken = [...outcomes(d, (x, fix) => x.subject.endsWith('/label') && fix.includes('/nodes/0/card/rows/0/value'))];
      expect(taken).toHaveLength(atLabel(validateDiagram(d).diagnostics).length);
      for (const { left } of taken) expect(atLabel(left)).toEqual([]);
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
      fc.property(stray, (value) => {
        const taken = [...outcomes(value, (d) => d.code === 'schema/unrecognized_keys')];
        expect(taken.length).toBeGreaterThan(0);
        for (const { fix, left } of taken) expect(count(left, 'schema/unrecognized_keys'), fix).toBe(0);
      }),
      { numRuns: 400 },
    );
  });

  it('is never dropped without a word when an object inside or around takes it', async () => {
    await fc.assert(
      fc.property(sound, fc.nat(), fc.constantFrom('evidence', 'brand', 'subtitle', 'title'), (d, at, k) => {
        const i = at % d.nodes.length;
        const path = k === 'evidence' ? ['nodes', i, 'card', k] : ['nodes', i, k];
        const [finding] = validateDiagram(edited(d, path, 'x')).diagnostics;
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
