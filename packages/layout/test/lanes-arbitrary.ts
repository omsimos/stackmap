import type { DiagramDraft } from '@stackmap/core';
import * as fc from 'fast-check';

export const EDGE_LABELS = ['ok', 'retry', 'needs approval', 'timeout after 30 seconds', 'WWWWWWWWWWWWWWWWWWWWWWWW'] as const;
export const TONES = [undefined, 'main', 'security', 'error'] as const;
export const KINDS = [undefined, 'async', 'return'] as const;
const STATES = ['start', 'active', 'waiting', 'decision', 'success', 'failure', 'neutral'] as const;
const STEPS = ['client', 'service', 'queue', 'security', 'database', 'gateway', 'external'] as const;

/** Workflows and lifecycles the schema accepts: a group stays in one lane, and a node is in one phase at most. */
export const laneDraft = (max: { nodes: number; edges: number }, min = { nodes: 1, edges: 0 }): fc.Arbitrary<DiagramDraft> =>
  fc
    .record({
      kind: fc.constantFrom('workflow' as const, 'lifecycle' as const),
      lanes: fc.integer({ min: 1, max: 4 }),
      nodes: fc.array(
        fc.record({ lane: fc.nat(3), type: fc.nat(6), tag: fc.boolean(), group: fc.option(fc.nat(1), { nil: undefined }), phase: fc.option(fc.nat(2), { nil: undefined }) }),
        { minLength: min.nodes, maxLength: max.nodes },
      ),
      edges: fc.array(
        fc.record({ from: fc.nat(), to: fc.nat(), label: fc.option(fc.constantFrom(...EDGE_LABELS), { nil: undefined }), kind: fc.constantFrom(...KINDS), tone: fc.constantFrom(...TONES) }),
        { minLength: min.edges, maxLength: max.edges },
      ),
      grouped: fc.boolean(),
      phased: fc.boolean(),
      groupLabel: fc.constantFrom('Group', 'A rather long group title here'),
    })
    .map((r) => {
      const types = r.kind === 'lifecycle' ? STATES : STEPS;
      const nodes = r.nodes.map((n, i) => {
        const lane = n.lane % r.lanes;
        return {
          id: `n${i}`,
          type: types[n.type]!,
          lane: `l${lane}`,
          ...(r.grouped && n.group !== undefined ? { group: `g${lane}-${n.group}` } : {}),
          card: { title: `N${i}`, ...(n.tag ? { tag: 'tag' } : {}) },
        };
      });
      const groups = [...new Set(nodes.flatMap((n) => n.group ?? []))].map((id) => ({ id, label: r.groupLabel }));
      const phases = [0, 1, 2]
        .map((p) => ({ id: `p${p}`, label: `P${p}`, nodes: r.nodes.flatMap((n, i) => (r.phased && n.phase === p ? [`n${i}`] : [])) }))
        .filter((p) => p.nodes.length);
      return {
        kind: r.kind,
        title: 't',
        lanes: Array.from({ length: r.lanes }, (_, i) => ({ id: `l${i}`, label: `Lane ${i}` })),
        nodes,
        edges: r.edges.map((e, i) => edge(i, e, nodes.length)),
        ...(groups.length ? { groups } : {}),
        ...(phases.length ? { phases } : {}),
      };
    });

export const TITLE_TEXT = fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'), minLength: 20, maxLength: 80 });
/** A card outside a group that calls every card in it: their labels want to sit where the group's title is. */
export const fanIntoGroup = (title: fc.Arbitrary<string>) =>
  fc
    .record({ title, labels: fc.array(fc.constantFrom(...EDGE_LABELS), { minLength: 3, maxLength: 5 }), chained: fc.boolean() })
    .map(({ title, labels, chained }) => ({
      title: 't',
      nodes: [
        { id: 'caller', type: 'service' as const, card: { title: 'Caller' } },
        ...labels.map((_, i) => ({ id: `n${i}`, type: 'service' as const, group: 'g', card: { title: `N${i}` } })),
      ],
      edges: [
        ...labels.map((label, i) => ({ id: `e${i}`, from: 'caller', to: `n${i}`, label })),
        ...(chained ? labels.slice(1).map((_, i) => ({ id: `next${i}`, from: `n${i}`, to: `n${i + 1}` })) : []),
      ],
      groups: [{ id: 'g', label: title }],
    }));

/** An edge between two of `count` nodes, whatever the numbers drawn for its ends. */
export const edge = (i: number, e: { from: number; to: number; label?: string; kind?: 'async' | 'return'; tone?: 'main' | 'security' | 'error' }, count: number) => ({
  id: `e${i}`,
  from: `n${e.from % count}`,
  to: `n${e.to % count}`,
  ...(e.label ? { label: e.label } : {}),
  ...(e.kind ? { kind: e.kind } : {}),
  ...(e.tone ? { tone: e.tone } : {}),
});
