import * as fc from 'fast-check';
import { CARDINALITIES, COMPACT_KINDS, DIAGRAM_KINDS, INFRA_TYPES, hasGroups, isLaneKind, STATE_TYPES, TABLE_TYPES, TIME_UNITS, type CardData, type DiagramDraft, type DiagramEdge, type DiagramKind, type DiagramNode } from '@stackmap/core';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const word = fc.constantFrom('orders', 'Payments API', 'cache', '注文', '🚀 launch', 'x', 'nightly export', 'the primary replica of the orders database');
const shortWord = fc.constantFrom('orders', 'reads', '注文', '🚀 launch');
/** `value` once for every `odds` times without it. */
const maybe = <T>(value: fc.Arbitrary<T>, odds = 1) => fc.oneof({ weight: odds, arbitrary: fc.constant(undefined) }, { weight: 1, arbitrary: value });
const dropUndefined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const rare = 6;

const footerItem = fc.record({ text: word });
const columnName = fc.constantFrom('id', 'user_id', 'order_id', 'email', 'created_at', 'the_primary_replica_of_the_orders_database');
const column = fc
  .record({ name: columnName, type: maybe(fc.constantFrom('uuid', 'timestamptz', 'character varying(255) collate "C"')), pk: maybe(fc.boolean(), 3), fk: maybe(fc.boolean(), 3), unique: maybe(fc.boolean(), 3), nullable: maybe(fc.boolean(), 3) })
  .map(dropUndefined);
const card = (compact: boolean, table: boolean): fc.Arbitrary<CardData> => {
  const section = compact || table ? 12 : 2;
  return fc
    .record({
      title: word,
      subtitle: maybe(word),
      brand: maybe(fc.constantFrom('postgresql', 'postgres', 'nothing-like-it'), rare),
      rows: maybe(fc.array(fc.record({ label: word, value: word }), { maxLength: 6 }), section),
      columns: maybe(fc.oneof({ weight: 3, arbitrary: fc.uniqueArray(column, { maxLength: 5, selector: (c) => c.name }) }, { weight: 1, arbitrary: fc.array(column, { maxLength: 3 }) }), table && !compact ? 1 : 30),
      stats: maybe(fc.array(fc.record({ value: word, label: word }), { maxLength: 3 }), section),
      statsNote: maybe(word, section),
      footer: maybe(fc.record({ left: maybe(footerItem), right: maybe(footerItem) }).map(dropUndefined), compact ? 12 : 2),
      cta: maybe(fc.record({ label: word }), section),
      tag: maybe(word, compact ? 2 : 12),
    })
    .map(dropUndefined);
};

const idsUpTo = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);
const mostly = (ids: string[], stray: string) => (ids.length ? fc.oneof({ weight: 20, arbitrary: fc.constantFrom(...ids) }, { weight: 1, arbitrary: fc.constant(stray) }) : fc.constant(stray));

/** A diagram the schema accepts, mostly sound, with every mistake the later rules look for turning up now and then. */
export const draftOf = (kinds: readonly DiagramKind[] = DIAGRAM_KINDS): fc.Arbitrary<DiagramDraft> =>
  fc
    .record({ kind: fc.constantFrom(...kinds), nodes: fc.integer({ min: 1, max: 6 }), edges: fc.nat(8), groups: fc.nat(3), lanes: fc.integer({ min: 1, max: 3 }), phases: fc.nat(3), dense: fc.nat(3).map((x) => x === 0) })
    .chain((n) => {
      const lane = isLaneKind(n.kind);
      const compact = (COMPACT_KINDS as readonly string[]).includes(n.kind) || n.dense || n.kind === 'waterfall';
      const [nodeIds, edgeIds, groupIds, laneIds] = [idsUpTo(n.nodes, 'n'), idsUpTo(n.edges, 'e'), idsUpTo(hasGroups(n.kind) ? n.groups : 0, 'group-'), idsUpTo(n.lanes, 'lane-')];
      const database = n.kind === 'database';
      const waterfall = n.kind === 'waterfall';
      const time = (max: number) => (waterfall ? fc.option(fc.nat(max), { nil: undefined, freq: 20 }) : maybe(fc.nat(max), 60));
      const types = n.kind === 'lifecycle' ? STATE_TYPES : database ? TABLE_TYPES : INFRA_TYPES;
      const type = fc.oneof({ weight: 20, arbitrary: fc.constantFrom(...types) }, { weight: 1, arbitrary: fc.constantFrom(...STATE_TYPES, ...INFRA_TYPES, ...TABLE_TYPES) });
      const node = (id: string): fc.Arbitrary<DiagramNode> =>
        fc
          .record({
            id: fc.oneof({ weight: 30, arbitrary: fc.constant(id) }, { weight: 1, arbitrary: fc.constantFrom(...nodeIds) }),
            type,
            group: groupIds.length ? maybe(mostly(groupIds, 'group')) : maybe(fc.constant('group'), 30),
            lane: lane ? fc.option(mostly(laneIds, 'lane'), { nil: undefined, freq: 20 }) : maybe(fc.constant('lane-0'), 30),
            start: time(40),
            duration: time(60),
            card: card(compact, database),
            evidence: maybe(fc.array(fc.record({ file: fc.constantFrom('src/api.ts', 'infra/main.tf'), line: maybe(fc.integer({ min: 1, max: 900 })), note: maybe(word) }).map(dropUndefined), { maxLength: 2 }), rare),
          })
          .map(dropUndefined);
      // Most spans are started by an earlier one, each once.
      const ends = (i: number) => (waterfall && i + 1 < nodeIds.length ? { from: mostly(nodeIds.slice(0, i + 1), 'n9'), to: mostly([nodeIds[i + 1]!], 'node') } : { from: mostly(nodeIds, 'n9'), to: mostly(nodeIds, 'node') });
      const edge = (id: string, i: number): fc.Arbitrary<DiagramEdge> =>
        fc.record({ id: fc.constant(id), ...ends(i), label: maybe(shortWord, waterfall ? 20 : 3), kind: maybe(fc.constantFrom('sync' as const, 'async' as const, 'return' as const), database ? 12 : 1), fromColumn: maybe(columnName, database ? 1 : 40), toColumn: maybe(columnName, database ? 1 : 40), cardinality: maybe(fc.constantFrom(...CARDINALITIES), database ? 1 : 40) }).map(dropUndefined);
      const members = (ids: string[], stray: string) => (ids.length ? fc.array(mostly(ids, stray), { maxLength: 4 }) : fc.constant([]));
      return fc
        .record({
          kind: fc.constant(n.kind),
          unit: maybe(fc.constantFrom(...TIME_UNITS), waterfall ? 1 : 60),
          title: word,
          source: maybe(fc.constant({ url: 'https://github.com/acme/shop' }), rare),
          illustrative: maybe(fc.boolean(), rare),
          notes: maybe(fc.array(fc.record({ title: word, items: fc.array(word, { minLength: 1, maxLength: 3 }) }), { maxLength: 2 }), rare),
          density: n.dense ? fc.constant('compact' as const) : fc.constant(undefined),
          direction: maybe(fc.constantFrom('RIGHT' as const, 'DOWN' as const), rare),
          nodes: fc.tuple(...nodeIds.map(node)),
          edges: fc.tuple(...edgeIds.slice(0, waterfall ? nodeIds.length : undefined).map(edge)),
          groups: groupIds.length ? fc.tuple(...groupIds.map((id) => fc.record({ id: fc.constant(id), label: word, parent: maybe(mostly(groupIds, 'group'), lane ? 12 : 2) }).map(dropUndefined))) : fc.constant(undefined),
          lanes: lane ? fc.constant(laneIds.map((id) => ({ id, label: id }))) : maybe(fc.constant([{ id: 'lane-0', label: 'Lane' }]), 20),
          phases: n.phases
            ? fc.tuple(...idsUpTo(n.phases, 'p').map((id) => (n.kind === 'sequence' ? members(edgeIds, 'e9').map((edges) => ({ id, label: id, edges })) : members(nodeIds, 'n9').map((nodes) => ({ id, label: id, nodes })))))
            : fc.constant(undefined),
          views: maybe(fc.array(members(nodeIds, 'n9').map((nodes, i = 0) => ({ id: `view-${i}`, label: 'v', nodes })), { maxLength: 1 }), rare),
        })
        .map((d) => dropUndefined(d) as DiagramDraft);
    });

const COLLECTIONS = ['nodes', 'edges', 'groups', 'lanes', 'phases', 'views'] as const;

/** A diagram drawn as another kind or density than it was written for, or with an id used twice. */
export const mixedUp: fc.Arbitrary<DiagramDraft> = fc
  .tuple(draftOf(), maybe(fc.constantFrom(...DIAGRAM_KINDS)), maybe(fc.constantFrom('compact' as const, null), 2), maybe(fc.tuple(fc.constantFrom(...COLLECTIONS), fc.nat(), fc.nat())))
  .map(([d, kind = d.kind, density = d.density, twice]) => {
    const out = dropUndefined({ ...clone(d), kind, density: density ?? undefined }) as DiagramDraft;
    if (!twice) return out;
    const [collection, one, other] = twice;
    const items = out[collection];
    if (items?.length) items[one % items.length]!.id = items[other % items.length]!.id;
    return out;
  });

/** Every object and array inside `value`, with its path. */
export function places(value: unknown, path: (string | number)[] = []): { path: (string | number)[]; value: unknown }[] {
  if (value === null || typeof value !== 'object') return [{ path, value }];
  const inner = Array.isArray(value) ? value.map((v, i) => [i, v] as const) : Object.entries(value);
  return [{ path, value }, ...inner.flatMap(([k, v]) => places(v, [...path, k]))];
}

export const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** `value` with what sits at `path` replaced, or deleted when `next` is undefined. */
export function edited(value: unknown, path: readonly (string | number)[], next: unknown): unknown {
  if (!path.length) return next;
  const out = clone(value);
  const holder = path.slice(0, -1).reduce((v, k) => (v as Record<string | number, unknown>)[k], out) as Record<string | number, unknown>;
  const key = path.at(-1)!;
  if (next !== undefined) Object.defineProperty(holder, key, { value: next, enumerable: true, configurable: true, writable: true });
  else if (Array.isArray(holder)) holder.splice(key as number, 1);
  else delete holder[key];
  return out;
}

const strange = fc.oneof(
  fc.jsonValue({ maxDepth: 1 }).map((v) => clone(v) as Json),
  fc.constantFrom<Json>(null, '', '   ', 0, -1, 1.5, 1e20, true, [], {}, 'Orders API', '../up', 'ftp://x', 'x'.repeat(30), '🚀'.repeat(13)),
);
const strayKey = fc.oneof(
  fc.constantFrom('name', 'label', 'title', 'description', 'desc', 'icon', 'logo', 'brand', 'text', 'url', 'href', 'kind', 'type', 'nodes', 'subtitel', 'evidence', 'value', 'file', 'id'),
  fc.constantFrom(...Object.getOwnPropertyNames(Object.prototype)),
  fc.string({ maxLength: 8 }),
);

/** A diagram with up to three values replaced, dropped or given a key they don't take: what an agent gets nearly right. */
export const nearlyValid: fc.Arbitrary<unknown> = fc
  .tuple(draftOf(), fc.array(fc.tuple(fc.nat(), fc.constantFrom('replace', 'drop', 'stray'), strange, strayKey), { minLength: 1, maxLength: 3 }))
  .map(([d, changes]) =>
    changes.reduce<unknown>((value, [at, how, next, key]) => {
      const all = places(value);
      const { path, value: old } = all[at % all.length]!;
      if (how === 'stray' && old !== null && typeof old === 'object' && !Array.isArray(old)) return edited(value, [...path, key], next);
      return path.length && how === 'drop' ? edited(value, path, undefined) : edited(value, path, next);
    }, clone(d)),
  );
