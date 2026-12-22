import * as fc from 'fast-check';
import type { DiagramDraft, DiagramNode } from '@stackmap/core';
import { CONTROL } from './view/hostile';

const PLAIN = [...'abcdefgXYZ 0123456789-_/.'];
const WIDE = ['注', '文', '한', '🚚', '❤️', '👩‍💻', '🇵🇭', 'ｗ'];
const JOINED = ['é', 'e\u0301', 'ﷺ', 'ก็'];
const CONTROLS = ['\x1b', '\x1b]52;c;aGk=\x07', '\x1b[2J', '\x07', '\x00', '\x7f', '\u009b31m', '\t'];

const characters = (controls: boolean) =>
  fc.oneof(
    { weight: 8, arbitrary: fc.constantFrom(...PLAIN) },
    { weight: 2, arbitrary: fc.constantFrom(...WIDE) },
    { weight: 1, arbitrary: fc.constantFrom(...JOINED) },
    ...(controls ? [{ weight: 2, arbitrary: fc.constantFrom(...CONTROLS) }] : []),
  );

/** Text the schema takes, of plain, wide and joined characters, and of terminal controls when `controls` is set. */
export const text = ({ controls = false, maxLength = 14 } = {}) =>
  fc
    .array(characters(controls), { minLength: 1, maxLength })
    .map((parts) => parts.join(''))
    .filter((s) => /[^\s\u0000-\u001f\u007f-\u009f]/.test(s) && (controls || !CONTROL.test(s)));

/** Strings JSON and HTML treat specially, inside any other text. */
export const markup = fc
  .array(
    fc.oneof(
      fc.constantFrom('</script>', '<script>', '<!--', '-->', '</head>', '</body>', '<title>', '</title>', '$&', '$$', "$'", '$`', '$1', '$<n>', '&amp;', '"', "'", '\\', '\u2028', '\u2029', '\ud800', '\0', '\n'),
      fc.string({ unit: 'binary', maxLength: 6 }),
    ),
    { maxLength: 8 },
  )
  .map((parts) => parts.join(''));

interface GraphOptions {
  controls?: boolean;
  kinds?: ('architecture' | 'dataflow' | 'sequence')[];
  maxNodes?: number;
}

const TYPES = ['service', 'database', 'queue', 'external', 'client'] as const;
const id = (i: number) => `n${i}`;

/** Diagrams the terminal view draws: any graph, with groups, labels, notes, evidence and views. */
export const graph = ({ controls = false, kinds = ['architecture', 'dataflow', 'sequence'], maxNodes = 6 }: GraphOptions = {}): fc.Arbitrary<DiagramDraft> => {
  const t = (maxLength: number) => text({ controls, maxLength });
  return fc
    .record({ kind: fc.constantFrom(...kinds), size: fc.integer({ min: 1, max: maxNodes }) })
    .chain(({ kind, size }) => {
      const at = fc.integer({ min: 0, max: size - 1 });
      const node = fc.record({
        type: fc.constantFrom(...TYPES),
        group: fc.option(fc.constantFrom('g0', 'g1'), { nil: undefined }),
        card: fc.record(
          {
            title: t(12),
            subtitle: t(20),
            rows: fc.array(fc.record({ label: t(8), value: t(8) }), { maxLength: 2 }),
            stats: fc.array(fc.record({ value: t(4), label: t(6) }), { maxLength: 2 }),
          },
          { requiredKeys: ['title'] },
        ),
        evidence: fc.option(fc.array(fc.record({ file: t(20), line: fc.option(fc.nat(500), { nil: undefined }), note: fc.option(t(20), { nil: undefined }) }), { maxLength: 2 }), { nil: undefined }),
      });
      return fc.record({
        title: t(16),
        subtitle: fc.option(t(30), { nil: undefined }),
        nodes: fc.array(node, { minLength: size, maxLength: size }),
        edges: fc.array(
          fc.record({ from: at, to: at, label: fc.option(t(14), { nil: undefined }), kind: fc.constantFrom('sync', 'async', 'return', undefined), tone: fc.constantFrom('main', 'security', 'error', undefined) }),
          { maxLength: size + 3 },
        ),
        groupLabels: fc.tuple(t(12), t(12)),
        views: fc.array(fc.record({ label: t(10), nodes: fc.uniqueArray(at, { minLength: 1 }) }), { maxLength: 3 }),
        notes: fc.array(fc.record({ title: t(10), items: fc.array(t(24), { minLength: 1, maxLength: 2 }) }), { maxLength: 1 }),
      }).map((d): DiagramDraft => {
        const grouped = kind !== 'sequence';
        const used = new Set<string | undefined>(grouped ? d.nodes.map((n) => n.group) : []);
        return {
          kind,
          title: d.title,
          subtitle: d.subtitle,
          source: { url: 'https://g.com/a/b/blob/main' },
          nodes: d.nodes.map(({ group, ...n }, i): DiagramNode => ({ id: id(i), ...n, ...(grouped && group ? { group } : {}) })),
          edges: d.edges.filter((e) => kind === 'sequence' || e.from !== e.to).map((e, i) => ({ ...e, id: `e${i}`, from: id(e.from), to: id(e.to) })),
          ...(used.has('g0') || used.has('g1')
            ? { groups: [{ id: 'g0', label: d.groupLabels[0] }, { id: 'g1', label: d.groupLabels[1], tone: 'security' as const }].filter((g) => used.has(g.id)) }
            : {}),
          views: d.views.map((v, i) => ({ id: `v${i}`, label: v.label, nodes: v.nodes.map(id) })),
          notes: d.notes,
        };
      });
    });
};
