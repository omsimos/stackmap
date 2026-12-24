import * as fc from 'fast-check';
import { INFRA_TYPES, type DiagramDraft, type DiagramEdge, type NodeType } from '@stackmap/core';
import schema from '../../../schema/stackmap.schema.json';
import type { ExploreAction } from './state';

/** Ids as the schema allows them. */
export const schemaId = fc.stringMatching(new RegExp(schema.properties.nodes.items.properties.id.pattern), { maxLength: 7 });

const MOST_NODES = 6;
const names = Array.from({ length: MOST_NODES }, (_, i) => `n${i}`);

export interface Ends {
  id: string;
  from: string;
  to: string;
  kind?: DiagramEdge['kind'];
}

/** Few nodes and many connections, so loops, replies, parallel connections and self-connections all turn up. */
export const connected = fc
  .record({
    ids: fc.integer({ min: 2, max: MOST_NODES }).map((n) => names.slice(0, n)),
    pairs: fc.array(fc.tuple(fc.nat(MOST_NODES - 1), fc.nat(MOST_NODES - 1), fc.constantFrom(undefined, 'sync' as const, 'async' as const, 'return' as const)), { maxLength: 11 }),
  })
  .map(({ ids, pairs }) => ({
    ids,
    edges: pairs.map(([a, b, kind], i): Ends => ({ id: `e${i}`, from: ids[a % ids.length]!, to: ids[b % ids.length]!, kind })),
  }));

export const drafts: fc.Arbitrary<DiagramDraft> = fc
  .record({
    graph: connected,
    kind: fc.constantFrom('architecture' as const, 'sequence' as const),
    types: fc.array(fc.constantFrom(...INFRA_TYPES.slice(0, 3)), { minLength: MOST_NODES, maxLength: MOST_NODES }),
    titles: fc.array(fc.string({ minLength: 1, maxLength: 12 }).filter((t) => /\S/.test(t)), { minLength: MOST_NODES, maxLength: MOST_NODES }),
    views: fc.uniqueArray(fc.tuple(schemaId, fc.subarray(names, { minLength: 1 })), { maxLength: 3, selector: ([id]) => id }),
  })
  .map(({ graph, kind, types, titles, views }) => ({
    kind,
    title: 'Generated',
    direction: 'RIGHT' as const,
    nodes: graph.ids.map((id, i) => ({ id, type: types[i]!, card: { title: titles[i]! } })),
    edges: graph.edges,
    views: views.map(([id, nodes]) => ({ id, label: id, nodes: nodes.filter((n) => graph.ids.includes(n)) })).filter((v) => v.nodes.length > 0),
  }));

/** Every change the viewer's own controls make to the explorer. */
export const userActions = (d: DiagramDraft): fc.Arbitrary<ExploreAction> => {
  const id = fc.constantFrom(...d.nodes.map((n) => n.id));
  const nodeType: fc.Arbitrary<NodeType> = fc.constantFrom(...d.nodes.map((n) => n.type));
  return fc.oneof(
    { weight: 4, arbitrary: fc.record({ type: fc.constant('select' as const), id: fc.option(id), reveal: fc.boolean() }) },
    { weight: 2, arbitrary: fc.constant({ type: 'toggleRoute' as const }) },
    fc.constantFrom<ExploreAction>({ type: 'clear' }, { type: 'toggleTrace' }, { type: 'togglePlay' }, { type: 'cycleSpeed' }, { type: 'showAllTypes' }),
    fc.record({ type: fc.constant('search' as const), query: fc.option(fc.string({ maxLength: 3 })) }),
    fc.record({ type: fc.constant('toggleType' as const), nodeType }),
    fc.record({ type: fc.constant('peek' as const), nodeType: fc.option(nodeType) }),
    fc.record({ type: fc.constant('view' as const), id: fc.option(fc.constantFrom(...(d.views ?? []).map((v) => v.id), 'n0')) }).filter((a) => a.id === null || !!d.views?.some((v) => v.id === a.id)),
  );
};

/** A diagram and what someone did in it, from a fresh page. */
export const sessions = drafts.chain((draft) => fc.record({ draft: fc.constant(draft), actions: fc.array(userActions(draft), { maxLength: 14 }) }));
