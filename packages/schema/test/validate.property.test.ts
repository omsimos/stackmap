import Ajv2020 from 'ajv/dist/2020.js';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { buildJsonSchema, LIMITS } from '../src/schema';
import { validateDiagram, type Diagnostic } from '../src/index';
import { clone, draftOf, edited, mixedUp, nearlyValid, places } from './arbitraries';

const anyInput = fc.oneof(nearlyValid, draftOf(), fc.jsonValue().map(clone));
const accepts = new Ajv2020({ strict: false }).compile(buildJsonSchema());
const unescaped = (pointer: string) => pointer.split('/').slice(1).map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'));
const isSchema = (d: Diagnostic) => d.code.startsWith('schema/');

it('any JSON value gets an answer: a typed diagram exactly when the schema accepts it, ok exactly when nothing is an error', async () => {
  await fc.assert(
    fc.property(anyInput, (input) => {
      const { ok, diagram, diagnostics } = validateDiagram(input);
      expect(ok).toBe(!diagnostics.some((d) => d.severity === 'error'));
      expect(diagram !== undefined).toBe(!diagnostics.some(isSchema));
      if (!diagram) expect(diagnostics.every(isSchema)).toBe(true);
    }),
    { numRuns: 600 },
  );
});

it('the published JSON Schema accepts exactly what the validator’s schema stage accepts', async () => {
  await fc.assert(
    fc.property(anyInput, (input) => {
      expect(accepts(input)).toBe(validateDiagram(input).diagram !== undefined);
    }),
    { numRuns: 600 },
  );
});

describe('every diagnostic', () => {
  it('points at a value in the input, or at a field missing from an object that is there', async () => {
    await fc.assert(
      fc.property(anyInput, (input) => {
        for (const { subject, code } of validateDiagram(input).diagnostics) {
          const path = unescaped(subject);
          const holder = path.slice(0, -1).reduce<unknown>((v, k) => (v as Record<string, unknown>)?.[k], input);
          if (path.length) expect(holder !== null && typeof holder === 'object', `${code} at ${subject}`).toBe(true);
          if (!code.startsWith('schema/') && path.length) expect(Object.hasOwn(holder as object, path.at(-1)!), `${code} at ${subject}`).toBe(true);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('offers fixes, each once, and says everything in words', async () => {
    await fc.assert(
      fc.property(anyInput, (input) => {
        const { diagnostics } = validateDiagram(input);
        for (const d of diagnostics) {
          expect(d.allowedFixes.length, d.code).toBeGreaterThan(0);
          expect(new Set(d.allowedFixes).size, d.code).toBe(d.allowedFixes.length);
          for (const words of [d.message, ...d.allowedFixes]) expect(words, d.code).not.toMatch(/undefined|\[object|NaN|^$|fix the value to match| a (array|object|int)\b/);
        }
      }),
      { numRuns: 400 },
    );
  });

  it('for a rejected value tells null from nothing at all, and shows a plain value as it was', async () => {
    await fc.assert(
      fc.property(anyInput, (input) => {
        for (const d of validateDiagram(input).diagnostics.filter((x) => isSchema(x) && x.code !== 'schema/unrecognized_keys')) {
          const path = unescaped(d.subject);
          const holder = path.slice(0, -1).reduce<unknown>((v, k) => (v as Record<string, unknown>)[k], input) as object;
          const there = path.length === 0 || Object.hasOwn(holder, path.at(-1)!);
          const value = path.reduce<unknown>((v, k) => (v as Record<string, unknown>)[k], input);
          expect(d.evidence.received, d.subject).toEqual(!there ? 'missing' : value !== null && typeof value === 'object' ? (Array.isArray(value) ? 'array' : 'object') : value);
          expect(d.allowedFixes.some((f) => f.startsWith('add the required')), d.subject).toBe(!there && d.code === 'schema/invalid_type');
        }
      }),
      { numRuns: 600 },
    );
  });

  it('for a rejected value carries evidence that survives JSON', async () => {
    await fc.assert(
      fc.property(anyInput, (input) => {
        const rejected = validateDiagram(input).diagnostics.filter(isSchema);
        expect(JSON.parse(JSON.stringify(rejected))).toStrictEqual(rejected);
      }),
      { numRuns: 400 },
    );
  });
});

it('validating changes nothing in the input, and validating the typed diagram says the same again', async () => {
  await fc.assert(
    fc.property(fc.oneof(nearlyValid, draftOf()), (input) => {
      const before = clone(input);
      const first = validateDiagram(input);
      expect(input).toEqual(before);
      if (first.diagram) expect(validateDiagram(first.diagram)).toEqual(first);
    }),
    { numRuns: 300 },
  );
});

it('what a diagnostic says survives being written as JSON', async () => {
  await fc.assert(
    fc.property(fc.oneof(nearlyValid, mixedUp), (value) => {
      const { diagnostics } = validateDiagram(value);
      expect(JSON.parse(JSON.stringify(diagnostics))).toStrictEqual(diagnostics);
    }),
    { numRuns: 400 },
  );
});

it('text that shows nothing is rejected wherever text is drawn', async () => {
  const DRAWN = new Set(['title', 'subtitle', 'label', 'value', 'text', 'statsNote', 'tag', 'note', 'caption']);
  const spaces = fc.constantFrom(' ', '\t', '\n', '\u00a0', '\u2003', '\u3000');
  // Up to U+FFFF: a pattern that reaches further can't be read by every regex engine that takes a JSON Schema.
  const undrawn = fc.constantFrom(...Array.from({ length: 0xffff }, (_, cp) => String.fromCharCode(cp)).filter((ch) => /\p{Default_Ignorable_Code_Point}/u.test(ch)), '\u2800', '\u007f', '\ufffa');
  const blank = fc.string({ unit: fc.oneof(spaces, undrawn), maxLength: 4 });
  await fc.assert(
    fc.property(draftOf(), fc.nat(), blank, (d, at, nothing) => {
      const texts = places(d).filter(({ path, value }) => typeof value === 'string' && DRAWN.has(String(path.at(-1))));
      const { path } = texts[at % texts.length]!;
      const { diagnostics } = validateDiagram(edited(d, path, nothing));
      expect(diagnostics.filter(isSchema).map((x) => x.subject)).toContain(`/${path.join('/')}`);
    }),
  );
});

it('text with one character that shows is taken, whatever invisible ones surround it', async () => {
  const invisible = fc.string({ unit: fc.constantFrom(' ', '\u3000', '\u200b', '\u200d', '\ufe0f', '\u00ad'), maxLength: 3 });
  const shown = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1 }).filter((c) => /[\p{L}\p{N}\p{P}\p{S}]/u.test(c) && !/[\u115f\u1160\u2800\u3164\uffa0]/.test(c));
  await fc.assert(
    fc.property(invisible, shown, invisible, (before, c, after) => {
      const d = { kind: 'architecture', title: before + c + after, nodes: [{ id: 'a', type: 'service', card: { title: 'a' } }], edges: [] };
      expect(validateDiagram(d).diagnostics).toEqual([]);
    }),
  );
});

describe('size limits', () => {
  const sized: Record<string, { limit: number; make: (n: number) => unknown }> = {
    nodes: { limit: LIMITS.nodes, make: (n) => ({ nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, type: 'service', card: { title: 'x' } })) }) },
    edges: { limit: LIMITS.edges, make: (n) => ({ edges: Array.from({ length: n }, (_, i) => ({ id: `e${i}`, from: 'a', to: 'a' })) }) },
    groups: { limit: LIMITS.groups, make: (n) => ({ groups: Array.from({ length: n }, (_, i) => ({ id: `g${i}`, label: 'G' })) }) },
    views: { limit: LIMITS.views, make: (n) => ({ views: Array.from({ length: n }, (_, i) => ({ id: `v${i}`, label: 'V', nodes: ['a'] })) }) },
    lanes: { limit: LIMITS.lanes, make: (n) => ({ lanes: Array.from({ length: n }, (_, i) => ({ id: `l${i}`, label: 'L' })) }) },
    phases: { limit: LIMITS.phases, make: (n) => ({ phases: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, label: 'P', nodes: ['a'] })) }) },
    notes: { limit: LIMITS.notes, make: (n) => ({ notes: Array.from({ length: n }, () => ({ title: 'N', items: ['i'] })) }) },
  };

  it.each(Object.entries(sized))('%s: the limit passes, one more is told how many to keep', (collection, { limit, make }) => {
    const base = { kind: 'architecture', title: 'T', nodes: [{ id: 'a', type: 'service', card: { title: 'a' } }], edges: [] };
    const tooBig = (n: number) => validateDiagram({ ...base, ...(make(n) as object) }).diagnostics.filter((d) => d.code === 'schema/too_big');
    expect(tooBig(limit)).toEqual([]);
    expect(tooBig(limit + 1)).toMatchObject([{ subject: `/${collection}`, allowedFixes: [`keep at most ${limit} items`] }]);
  });

  it('a swimlane diagram holds 200 nodes, not 201', () => {
    const lanes = [{ id: 'l', label: 'L' }];
    const tooMany = (n: number) =>
      validateDiagram({ kind: 'workflow', title: 'T', lanes, nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, type: 'service', lane: 'l', card: { title: 'x' } })), edges: [] }).diagnostics.filter(
        (d) => d.code === 'semantics/too-many-for-kind',
      );
    expect(tooMany(LIMITS.laneNodes)).toEqual([]);
    expect(tooMany(LIMITS.laneNodes + 1)).toMatchObject([{ severity: 'error', evidence: { count: 201, max: 200 } }]);
  });
});
