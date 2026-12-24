import * as fc from 'fast-check';
import { NODE_TYPES, type CardData, type DiagramDraft, type DiagramEdge, type DiagramPhase } from '../src/index';

const character = fc.oneof(
  { weight: 8, arbitrary: fc.string({ unit: 'grapheme-ascii', minLength: 1, maxLength: 1 }) },
  { weight: 1, arbitrary: fc.string({ unit: 'grapheme', minLength: 1, maxLength: 1 }) },
  { weight: 1, arbitrary: fc.constantFrom('数', '注', '🚀', '❤️', '👩‍👩‍👧', 'é') },
);

export const text = fc.string({ unit: character, minLength: 1, maxLength: 30 }).filter((s) => /\S/.test(s));
export const asciiText = fc.string({ unit: 'grapheme-ascii', maxLength: 40 });
/** White space that `white-space: nowrap` collapses. */
export const blanks = fc.string({ unit: fc.constantFrom(' ', '\t', '\n', '\r'), minLength: 1, maxLength: 6 });

const footerItem = fc.record({ text, icon: fc.constantFrom('region' as const, 'secure' as const, 'members' as const) }, { requiredKeys: ['text'] });

export const card: fc.Arbitrary<CardData> = fc.record(
  {
    title: text,
    subtitle: text,
    rows: fc.array(fc.record({ label: text, value: text, mono: fc.boolean() }, { requiredKeys: ['label', 'value'] }), { maxLength: 6 }),
    stats: fc.array(fc.record({ value: text, label: text }), { maxLength: 3 }),
    statsNote: text,
    footer: fc.record({ left: footerItem, right: footerItem }, { requiredKeys: [] }),
    cta: fc.record({ label: text, href: fc.constant('https://acme.dev') }, { requiredKeys: ['label'] }),
    tag: text,
  },
  { requiredKeys: ['title'] },
);

/** A small swimlane diagram: any edges, loops and replies included, and any split of its nodes over the phases. */
export const laneDraft: fc.Arbitrary<DiagramDraft> = fc
  .record({ nodes: fc.integer({ min: 1, max: 9 }), lanes: fc.integer({ min: 1, max: 4 }), phases: fc.integer({ min: 0, max: 4 }) })
  .chain(({ nodes, lanes, phases }) => {
    const node = fc.nat(nodes - 1).map((i) => `n${i}`);
    return fc.record({
      lane: fc.array(fc.nat(lanes - 1), { minLength: nodes, maxLength: nodes }),
      phase: fc.array(fc.integer({ min: -1, max: phases - 1 }), { minLength: nodes, maxLength: nodes }),
      ends: fc.array(fc.record({ from: node, to: node, kind: fc.constantFrom('sync' as const, 'sync' as const, 'async' as const, 'return' as const) }), { maxLength: 16 }),
      type: fc.constantFrom(...NODE_TYPES),
    }).map(({ lane, phase, ends, type }): DiagramDraft => {
      const ids = lane.map((_, i) => `n${i}`);
      return {
        kind: 'workflow',
        title: 't',
        lanes: Array.from({ length: lanes }, (_, i) => ({ id: `l${i}`, label: `Lane ${i}` })),
        nodes: ids.map((id, i) => ({ id, type, lane: `l${lane[i]}`, card: { title: id } })),
        edges: ends.map((e, i): DiagramEdge => ({ id: `e${i}`, ...e })),
        ...(phases ? { phases: Array.from({ length: phases }, (_, p): DiagramPhase => ({ id: `p${p}`, label: `Phase ${p}`, nodes: ids.filter((_id, i) => phase[i] === p) })) } : {}),
      };
    });
  });
