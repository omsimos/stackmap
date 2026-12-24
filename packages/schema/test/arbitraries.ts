import * as fc from 'fast-check';
import { COMPACT_KINDS, DIAGRAM_KINDS, INFRA_TYPES, isLaneKind, STATE_TYPES, type CardData, type DiagramDraft, type DiagramEdge, type DiagramKind, type DiagramNode } from '@stackmap/core';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const word = fc.constantFrom('orders', 'Payments API', 'cache', '注文', '🚀 launch', 'x', 'nightly export', 'the primary replica of the orders database');
const shortWord = fc.constantFrom('orders', 'reads', '注文', '🚀 launch');
/** `value` once for every `odds` times without it. */
const maybe = <T>(value: fc.Arbitrary<T>, odds = 1) => fc.oneof({ weight: odds, arbitrary: fc.constant(undefined) }, { weight: 1, arbitrary: value });
const dropUndefined = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
const rare = 6;

const footerItem = fc.record({ text: word });
const card = (compact: boolean): fc.Arbitrary<CardData> => {
  const section = compact ? 12 : 2;
  return fc
    .record({
      title: word,
      subtitle: maybe(word),
      brand: maybe(fc.constantFrom('postgresql', 'postgres', 'nothing-like-it'), rare),
      rows: maybe(fc.array(fc.record({ label: word, value: word }), { maxLength: 6 }), section),
      stats: maybe(fc.array(fc.record({ value: word, label: word }), { maxLength: 3 }), section),
      statsNote: maybe(word, section),
      footer: maybe(fc.record({ left: maybe(footerItem), right: maybe(footerItem) }).map(dropUndefined), section),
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
      const compact = (COMPACT_KINDS as readonly string[]).includes(n.kind) || n.dense;
      const [nodeIds, edgeIds, groupIds, laneIds] = [idsUpTo(n.nodes, 'n'), idsUpTo(n.edges, 'e'), idsUpTo(n.kind === 'sequence' ? 0 : n.groups, 'group-'), idsUpTo(n.lanes, 'lane-')];
      const types = n.kind === 'lifecycle' ? STATE_TYPES : INFRA_TYPES;
      const type = fc.oneof({ weight: 20, arbitrary: fc.constantFrom(...types) }, { weight: 1, arbitrary: fc.constantFrom(...STATE_TYPES, ...INFRA_TYPES) });
      const node = (id: string): fc.Arbitrary<DiagramNode> =>
        fc
          .record({
            id: fc.oneof({ weight: 30, arbitrary: fc.constant(id) }, { weight: 1, arbitrary: fc.constantFrom(...nodeIds) }),
            type,
            group: groupIds.length ? maybe(mostly(groupIds, 'group')) : maybe(fc.constant('group'), 30),
            lane: lane ? fc.option(mostly(laneIds, 'lane'), { nil: undefined, freq: 20 }) : maybe(fc.constant('lane-0'), 30),
            card: card(compact),
            evidence: maybe(fc.array(fc.record({ file: fc.constantFrom('src/api.ts', 'infra/main.tf'), line: maybe(fc.integer({ min: 1, max: 900 })), note: maybe(word) }).map(dropUndefined), { maxLength: 2 }), rare),
          })
          .map(dropUndefined);
      const edge = (id: string): fc.Arbitrary<DiagramEdge> =>
        fc.record({ id: fc.constant(id), from: mostly(nodeIds, 'n9'), to: mostly(nodeIds, 'node'), label: maybe(shortWord, 3), kind: maybe(fc.constantFrom('sync' as const, 'async' as const, 'return' as const)) }).map(dropUndefined);
      const members = (ids: string[], stray: string) => (ids.length ? fc.array(mostly(ids, stray), { maxLength: 4 }) : fc.constant([]));
      return fc
        .record({
          kind: fc.constant(n.kind),
          title: word,
          source: maybe(fc.constant({ url: 'https://github.com/acme/shop' }), rare),
          notes: maybe(fc.array(fc.record({ title: word, items: fc.array(word, { minLength: 1, maxLength: 3 }) }), { maxLength: 2 }), rare),
          density: n.dense ? fc.constant('compact' as const) : fc.constant(undefined),
          direction: maybe(fc.constantFrom('RIGHT' as const, 'DOWN' as const), rare),
          nodes: fc.tuple(...nodeIds.map(node)),
          edges: fc.tuple(...edgeIds.map(edge)),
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
