import type { DiagramDraft } from '@stackmap/core';
import * as fc from 'fast-check';
import { edge, EDGE_LABELS, KINDS, TONES } from './lanes-arbitrary';

const TYPES = ['client', 'service', 'queue', 'security', 'database', 'gateway', 'external'] as const;
export const GROUP_LABELS = ['Group', 'Private subnet, eu-west-1 region'] as const;

/** Architecture and dataflow diagrams the schema accepts: groups nest without a cycle, and stages hold ungrouped nodes. */
export const elkDraft = (max: { nodes: number; edges: number }): fc.Arbitrary<DiagramDraft> =>
  fc
    .record({
      kind: fc.constantFrom('architecture' as const, 'dataflow' as const),
      direction: fc.constantFrom('RIGHT' as const, 'DOWN' as const),
      compact: fc.boolean(),
      nodes: fc.array(fc.record({ type: fc.nat(6), rows: fc.nat(4), group: fc.option(fc.nat(3), { nil: undefined }), phase: fc.nat(3) }), { minLength: 1, maxLength: max.nodes }),
      groups: fc.array(fc.record({ parent: fc.option(fc.nat(), { nil: undefined }), label: fc.constantFrom(...GROUP_LABELS), secure: fc.boolean() }), { maxLength: 4 }),
      edges: fc.array(
        fc.record({ from: fc.nat(), to: fc.nat(), label: fc.option(fc.constantFrom(...EDGE_LABELS), { nil: undefined }), kind: fc.constantFrom(...KINDS), tone: fc.constantFrom(...TONES) }),
        { maxLength: max.edges },
      ),
      staged: fc.boolean(),
    })
    .map((r) => {
      const groups = r.groups.map((g, i) => ({
        id: `g${i}`,
        label: g.label,
        ...(i > 0 && g.parent !== undefined ? { parent: `g${g.parent % i}` } : {}),
        ...(g.secure ? { tone: 'security' as const } : {}),
      }));
      const nodes = r.nodes.map((n, i) => ({
        id: `n${i}`,
        type: TYPES[n.type]!,
        ...(groups.length && n.group !== undefined ? { group: `g${n.group % groups.length}` } : {}),
        card: r.compact ? { title: `N${i}`, ...(n.rows > 2 ? { tag: 'tag' } : {}) } : { title: `N${i}`, rows: Array.from({ length: n.rows }, (_, j) => ({ label: `k${j}`, value: 'v' })) },
      }));
      const phases = [0, 1, 2, 3]
        .map((p) => ({ id: `p${p}`, label: `P${p}`, nodes: nodes.flatMap((n, i) => (r.staged && !n.group && r.nodes[i]!.phase === p ? [n.id] : [])) }))
        .filter((p) => p.nodes.length);
      return {
        kind: r.kind,
        title: 't',
        direction: r.direction,
        ...(r.compact ? { density: 'compact' as const } : {}),
        nodes,
        edges: r.edges.map((e, i) => edge(i, e, nodes.length)),
        ...(groups.length ? { groups } : {}),
        ...(phases.length ? { phases } : {}),
      };
    });
