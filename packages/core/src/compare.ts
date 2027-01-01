import { cardVariant } from './card-metrics';
import { columnBadges, NULLABLE_MARK } from './card-text';
import { TYPE_LABELS } from './diagram-stats';
import { relationOf, type Relation } from './relations';
import { convertTime, exactTime, settled, spanPart, spanTimes, timeUnit, type SpanPart, type SpanTimes } from './spans';
import { isLaneKind, type CardData, type DiagramDraft, type DiagramEdge, type DiagramGroup, type DiagramLane, type DiagramNode, type DiagramPhase, type DiagramView, type TableColumn } from './types';

export const CHANGE_STATUSES = ['added', 'removed', 'changed'] as const;
export type ChangeStatus = (typeof CHANGE_STATUSES)[number];
/** Drawn before the label of a connection that changed, so its status doesn't rest on colour alone. */
export const CHANGE_MARKS: Record<ChangeStatus, string> = { added: '+', removed: '−', changed: '~' };

export const CHANGE_LABELS: Record<ChangeStatus, string> = { added: 'Added', removed: 'Removed', changed: 'Changed' };

/** One thing that reads differently in the two versions; a side is left out where that version has no such thing. */
export interface FieldChange {
  field: string;
  before?: string;
  after?: string;
}

export interface Change {
  status: ChangeStatus;
  /** what differs, for `changed` */
  fields?: FieldChange[];
  /** database: the columns of a changed table that differ */
  columns?: { name: string; status: ChangeStatus }[];
  /** waterfall: when a span whose times differ ran before, in the later version's unit */
  was?: SpanTimes;
  /** waterfall: what a removed span was of the earlier version */
  part?: SpanPart;
}

/** How a diagram differs from an earlier version; nodes and edges left out are the same in both. */
export interface DiagramChanges {
  nodes: Record<string, Change>;
  edges: Record<string, Change>;
  /** what differs about the diagram itself: its title, notes, groups, lanes, phases and views */
  diagram: FieldChange[];
  /** the earlier version's `source`, for the evidence of what was removed */
  source?: { url: string };
  /** database: what each relation is in its own version, where the two versions' columns together would tell otherwise */
  relations?: Record<string, Relation>;
}

export interface Comparison {
  /** the later version with everything the earlier one alone had put back in its place */
  draft: DiagramDraft;
  changes: DiagramChanges;
}

/** `after`, with what only `before` has inserted behind the item it followed there. */
function weave<T>(before: readonly T[], after: readonly T[], idOf: (item: T) => string): T[] {
  const kept = new Set(after.map(idOf));
  const lead: T[] = [];
  const behind = new Map<string, T[]>();
  let place = lead;
  for (const item of before) {
    const id = idOf(item);
    if (!kept.has(id)) place.push(item);
    else behind.set(id, (place = []));
  }
  return [...lead, ...after.flatMap((item) => [item, ...(behind.get(idOf(item)) ?? [])])];
}

/** Fields in the order they are read, each under a key no other field of the thing has. */
type Fields = Map<string, { field: string; value: string }>;

function fieldsOf(entries: [field: string, value: string | undefined, kind?: string][]): Fields {
  const fields: Fields = new Map();
  const seen = new Map<string, number>();
  for (const [field, value, kind = ''] of entries) {
    const nth = (seen.get(`${kind}/${field}`) ?? 0) + 1;
    seen.set(`${kind}/${field}`, nth);
    if (value !== undefined) fields.set(`${kind}/${field}/${nth}`, { field, value });
  }
  return fields;
}

function differences(before: Fields, after: Fields): FieldChange[] {
  return weave([...before.keys()], [...after.keys()], (k) => k).flatMap((key) => {
    const [was, is] = [before.get(key), after.get(key)];
    return was?.value === is?.value ? [] : [{ field: (is ?? was)!.field, before: was?.value, after: is?.value }];
  });
}

const describeColumn = (c: TableColumn) => [`${c.type ?? ''}${c.nullable ? NULLABLE_MARK : ''}`, ...columnBadges(c)].filter(Boolean).join(' ') || 'no type';
const labelOf = (list: readonly { id: string; label: string }[] | undefined, id: string | undefined) => list?.find((x) => x.id === id)?.label;
const phaseWith = (d: DiagramDraft, list: 'nodes' | 'edges', id: string) => d.phases?.find((p) => p[list]?.includes(id))?.id;

const CONTAINERS = { Group: 'groups', Lane: 'lanes', Phase: 'phases' } as const;

type Containers = readonly { id: string; label: string }[];

/** The earlier version with its spans timed in the later one's unit. */
function inUnitOf(before: DiagramDraft, after: DiagramDraft): DiagramDraft {
  const [from, to] = [timeUnit(before), timeUnit(after)];
  if (before.kind !== 'waterfall' || from === to) return before;
  const convert = (n: DiagramNode) => ({ ...n, start: convertTime(n.start!, from, to), duration: convertTime(n.duration!, from, to) });
  return { ...before, unit: to, nodes: before.nodes.map(convert) };
}

/** The earlier version with its groups, lanes, phases and views under the ids the later one gives them: a new id for the same label is still the same thing. */
function aligned(before: DiagramDraft, after: DiagramDraft): DiagramDraft {
  const renamed = (was: Containers = [], is: Containers = []) => {
    const free = is.filter((x) => !was.some((y) => y.id === x.id));
    const ids = new Map<string, string>();
    for (const x of was) {
      if (is.some((y) => y.id === x.id)) continue;
      const at = free.findIndex((y) => y.label === x.label);
      if (at >= 0) ids.set(x.id, free.splice(at, 1)[0]!.id);
    }
    return <T extends string | undefined>(id: T) => (ids.get(id ?? '') ?? id) as T;
  };
  const group = renamed(before.groups, after.groups);
  const lane = renamed(before.lanes, after.lanes);
  const phase = renamed(before.phases, after.phases);
  const view = renamed(before.views, after.views);
  return {
    ...before,
    groups: before.groups?.map((g) => ({ ...g, id: group(g.id), ...(g.parent === undefined ? {} : { parent: group(g.parent) }) })),
    lanes: before.lanes?.map((l) => ({ ...l, id: lane(l.id) })),
    phases: before.phases?.map((p) => ({ ...p, id: phase(p.id) })),
    views: before.views?.map((v) => ({ ...v, id: view(v.id) })),
    nodes: before.nodes.map((n) => ({ ...n, ...(n.group === undefined ? {} : { group: group(n.group) }), ...(n.lane === undefined ? {} : { lane: lane(n.lane) }) })),
  };
}

/** The labels of what both versions list, where their order differs. */
function orderChange(field: string, before: Containers = [], after: Containers = []): FieldChange[] {
  const shared = (list: Containers, other: Containers) => list.filter((x) => other.some((y) => y.id === x.id));
  const [was, is] = [shared(before, after), shared(after, before)];
  const labels = (list: Containers) => list.map((x) => x.label).join(', ');
  return was.every((x, i) => x.id === is[i]!.id) ? [] : [{ field, before: labels(was), after: labels(is) }];
}

/** Moves between groups, lanes and phases; one renamed, drawn around what was there or dissolved is the diagram's change, not each member's. */
function moved(field: keyof typeof CONTAINERS, before: DiagramDraft, after: DiagramDraft, from: string | undefined, to: string | undefined): FieldChange[] {
  const [was, is] = [before[CONTAINERS[field]], after[CONTAINERS[field]]];
  const drawnAround = from === undefined && labelOf(was, to) === undefined;
  const dissolved = to === undefined && labelOf(is, from) === undefined;
  return from === to || drawnAround || dissolved ? [] : [{ field, before: labelOf(was, from), after: labelOf(is, to) }];
}

/** Columns differ one by one only where both versions list them; a table that doesn't has left them unsaid. */
const bothListColumns = (a: DiagramNode, b: DiagramNode) => !!a.card.columns?.length && !!b.card.columns?.length;

function nodeFields({ type, card }: DiagramNode, eachColumn: boolean): Fields {
  const columns = card.columns ?? [];
  return fieldsOf([
    ['Title', card.title],
    ['Subtitle', card.subtitle],
    ['Type', TYPE_LABELS[type]],
    ['Brand', card.brand],
    ['Tag', card.tag],
    ...(eachColumn ? columns.map((c): [string, string, string] => [c.name, describeColumn(c), 'column']) : []),
    ['Columns', columns.length && !eachColumn ? `${columns.length} listed` : undefined],
    ...(card.rows ?? []).map((r): [string, string, string] => [r.label, r.value, 'row']),
    ...(card.stats ?? []).map((s): [string, string, string] => [s.label, s.value, 'stat']),
    ['Note', card.stats?.length ? card.statsNote : undefined],
    ['Footer, left', card.footer?.left?.text],
    ['Footer, right', card.footer?.right?.text],
    ['Link', card.cta && [card.cta.label, card.cta.href].filter(Boolean).join(' · ')],
  ]);
}

const columnsOf = (n: DiagramNode) => n.card.columns!.map(({ name }) => ({ id: name, label: name }));

/** The edge that started a span, and the title of the span it comes from. */
const startOf = (d: DiagramDraft, id: string) => {
  const edge = d.edges.find((e) => e.to === id);
  return edge && { id: edge.from, title: d.nodes.find((n) => n.id === edge.from)!.card.title, waited: edge.kind === 'async' ? 'no' : 'yes', tone: edge.tone };
};

function spanChanges(before: DiagramDraft, after: DiagramDraft, was: DiagramNode, is: DiagramNode): FieldChange[] {
  if (after.kind !== 'waterfall') return [];
  const unit = timeUnit(after);
  const times = (n: DiagramNode) => fieldsOf([['Start', exactTime(n.start!, unit)], ['Duration', exactTime(n.duration!, unit)]]);
  const [from, to] = [startOf(before, was.id), startOf(after, is.id)];
  const told = (x: typeof from) => x && (from?.title === to?.title ? `${x.title} (${x.id})` : x.title);
  // The line from its parent is a short one in the rail of names: a span says what differs about it as well.
  const line = (x: typeof from) => fieldsOf([['Waited for', x?.waited], ['Line tone', x?.tone]]);
  return [
    ...differences(times(was), times(is)),
    ...(from?.id === to?.id ? [] : [{ field: 'Started by', before: told(from), after: told(to) }]),
    ...(from && to ? differences(line(from), line(to)) : []),
  ];
}

function nodeChanges(before: DiagramDraft, after: DiagramDraft, was: DiagramNode, is: DiagramNode): FieldChange[] {
  const eachColumn = bothListColumns(was, is);
  return [
    ...differences(nodeFields(was, eachColumn), nodeFields(is, eachColumn)),
    ...spanChanges(before, after, was, is),
    ...(eachColumn ? orderChange('Column order', columnsOf(was), columnsOf(is)) : []),
    ...moved('Group', before, after, was.group, is.group),
    ...moved('Lane', before, after, was.lane, is.lane),
    ...moved('Phase', before, after, phaseWith(before, 'nodes', was.id), phaseWith(after, 'nodes', is.id)),
  ];
}

const STYLES = { sync: 'direct', async: 'async', return: 'reply or return' } as const;

function edgeFields(d: DiagramDraft, e: DiagramEdge): Fields {
  const database = d.kind === 'database';
  return fieldsOf([
    ['Label', e.label],
    ['Style', database ? undefined : STYLES[e.kind ?? 'sync']],
    ['Tone', e.tone],
    ['From column', e.fromColumn],
    ['To column', e.toColumn],
    ['Cardinality', database ? relationOf(d, e).cardinality.replaceAll('-', ' ') : undefined],
  ]);
}

function columnChanges(before: DiagramNode, after: DiagramNode): { columns: TableColumn[]; changed: NonNullable<Change['columns']> } {
  const [was, is] = [before.card.columns ?? [], after.card.columns ?? []];
  const columns = weave(was, is, (c) => c.name);
  const changed = columns.flatMap(({ name }): { name: string; status: ChangeStatus }[] => {
    const [a, b] = [was.find((c) => c.name === name), is.find((c) => c.name === name)];
    if (a && b && describeColumn(a) === describeColumn(b)) return [];
    return [{ name, status: !a ? 'added' : !b ? 'removed' : 'changed' }];
  });
  return { columns, changed };
}

/**
 * Which earlier edge each later one is: one that joins and says the same, by its id first where several do, then the
 * one with its id between the same two nodes, then any between them. Ids alone would mislead: numbered ones shift.
 */
function matchEdges(before: readonly DiagramEdge[], after: readonly DiagramEdge[]): Map<DiagramEdge, DiagramEdge> {
  const match = new Map<DiagramEdge, DiagramEdge>();
  const ends = (e: DiagramEdge) => [e.from, e.to];
  const says = (e: DiagramEdge) => [...ends(e), e.fromColumn, e.toColumn, e.label, e.kind ?? 'sync'];
  const keys: ((e: DiagramEdge) => unknown[])[] = [(e) => [e.id, ...says(e)], says, (e) => [e.id, ...ends(e)], ends];
  const taken = new Set<DiagramEdge>();
  for (const keyOf of keys) {
    const free = new Map<string, DiagramEdge[]>();
    for (const e of before) if (!taken.has(e)) free.set(JSON.stringify(keyOf(e)), [...(free.get(JSON.stringify(keyOf(e))) ?? []), e]);
    for (const e of after) {
      const earlier = match.has(e) ? undefined : free.get(JSON.stringify(keyOf(e)))?.shift();
      if (!earlier) continue;
      match.set(e, earlier);
      taken.add(earlier);
    }
  }
  return match;
}

/** The items of a longest run already in rising order: what stayed in place when a list was reordered. */
function longestRising(values: number[]): Set<number> {
  const tails: number[] = [];
  const previous: (number | undefined)[] = [];
  values.forEach((v, i) => {
    let at = tails.findIndex((t) => values[t]! >= v);
    if (at < 0) at = tails.length;
    previous[i] = tails[at - 1];
    tails[at] = i;
  });
  const kept = new Set<number>();
  for (let i = tails.at(-1); i !== undefined; i = previous[i]) kept.add(i);
  return kept;
}

/** Messages whose place among those in both versions changed: in a sequence the order is the meaning. */
function reordered(before: readonly DiagramEdge[], after: readonly DiagramEdge[], match: Map<DiagramEdge, DiagramEdge>): Map<DiagramEdge, FieldChange> {
  const shared = after.filter((e) => match.has(e));
  const places = shared.map((e) => before.indexOf(match.get(e)!));
  const still = longestRising(places);
  return new Map(shared.flatMap((e, i) => (still.has(i) ? [] : [[e, { field: 'Position', before: String(places[i]! + 1), after: String(after.indexOf(e) + 1) }] as const])));
}

/** Time bands hold their stretch of messages; a removed one joins its old band only from right beside it. */
function timeBands(before: DiagramDraft, after: DiagramDraft, edges: readonly DiagramEdge[], earlierId: Map<DiagramEdge, string>): DiagramPhase[] | undefined {
  const added = new Map<string, string[]>();
  const phaseOf = (e: DiagramEdge) => phaseWith(after, 'edges', e.id);
  let last: string | undefined;
  edges.forEach((e, i) => {
    const was = earlierId.get(e);
    if (was === undefined) return void (last = phaseOf(e));
    const home = phaseWith(before, 'edges', was);
    const next = edges.slice(i + 1).find((x) => !earlierId.has(x));
    if (home === undefined || (last !== home && (!next || phaseOf(next) !== home))) return;
    added.set(home, [...(added.get(home) ?? []), e.id]);
    last = home;
  });
  return after.phases?.map((p) => (added.has(p.id) ? { ...p, edges: [...p.edges!, ...added.get(p.id)!] } : p));
}

/** What a list of groups, lanes, phases or views lost, gained, renamed or, in the words of `traits`, says differently. */
function containerChanges<T extends { id: string; label: string }>(field: string, before: readonly T[] = [], after: readonly T[] = [], traits: (was: T, is: T) => [was: string, is: string][] = () => []): FieldChange[] {
  return weave(before, after, (x) => x.id).flatMap(({ id }) => {
    const [was, is] = [before.find((x) => x.id === id), after.find((x) => x.id === id)];
    const told = was && is ? traits(was, is).filter(([a, b]) => a !== b) : [];
    if (was?.label === is?.label && !told.length) return [];
    return [{ field, before: was && [was.label, ...told.map(([a]) => a)].join(', '), after: is && [is.label, ...told.map(([, b]) => b)].join(', ') }];
  });
}

const groupTraits =
  (before: DiagramDraft, after: DiagramDraft) =>
  (was: DiagramGroup, is: DiagramGroup): [string, string][] => {
    const inside = (label: string | undefined) => (label === undefined ? 'on its own' : `in ${label}`);
    const boundary = (g: DiagramGroup) => (g.tone === 'security' ? 'a trust boundary' : 'no trust boundary');
    const [parent] = moved('Group', before, after, was.parent, is.parent);
    return [...(parent ? [[inside(parent.before), inside(parent.after)] as [string, string]] : []), [boundary(was), boundary(is)]];
  };

const laneTraits = (was: DiagramLane, is: DiagramLane): [string, string][] => {
  const path = (l: DiagramLane) => (l.tone === 'exception' ? 'for failures' : 'not for failures');
  return [[path(was), path(is)]];
};

/** Views are told apart by what they show of both versions: what was added or removed is counted as itself. */
function viewChanges(before: DiagramDraft, after: DiagramDraft): FieldChange[] {
  const title = new Map(after.nodes.map((n) => [n.id, n.card.title]));
  const shared = new Set(before.nodes.flatMap((n) => (title.has(n.id) ? [n.id] : [])));
  const only = (v: DiagramView, other: DiagramView) => v.nodes.filter((id) => shared.has(id) && !other.nodes.includes(id)).map((id) => title.get(id)).join(', ') || undefined;
  return [
    ...containerChanges('View', before.views, after.views),
    ...(after.views ?? []).flatMap((is) => {
      const was = before.views?.find((v) => v.id === is.id);
      if (!was) return [];
      const [left, joined] = [only(was, is), only(is, was)];
      return [
        ...(was.caption === is.caption ? [] : [{ field: `Caption of ${is.label}`, before: was.caption, after: is.caption }]),
        ...(left || joined ? [{ field: `Shown in ${is.label}`, before: left, after: joined }] : []),
      ];
    }),
  ];
}

const diagramFields = (d: DiagramDraft) =>
  fieldsOf([['Title', d.title], ['Subtitle', d.subtitle], ['Figures', d.illustrative ? 'illustrative' : undefined], ...(d.notes ?? []).map((n): [string, string, string] => [`Note: ${n.title}`, n.items.join(' · '), 'note'])]);

function diagramChanges(before: DiagramDraft, after: DiagramDraft): FieldChange[] {
  return [
    ...differences(diagramFields(before), diagramFields(after)),
    ...containerChanges('Group', before.groups, after.groups, groupTraits(before, after)),
    ...containerChanges('Lane', before.lanes, after.lanes, laneTraits),
    ...orderChange('Lane order', before.lanes, after.lanes),
    ...containerChanges('Phase', before.phases, after.phases),
    // A sequence's time bands follow its messages, whose order is compared one by one.
    ...(after.kind === 'sequence' ? [] : orderChange('Phase order', before.phases, after.phases)),
    ...viewChanges(before, after),
  ];
}

/** What each relation is in its own version, for those the merged tables' columns would tell otherwise. */
function ownRelations(both: DiagramDraft, before: DiagramDraft, after: DiagramDraft, earlierId: Map<DiagramEdge, string>): Record<string, Relation> {
  const past = new Map(before.edges.map((e) => [e.id, e]));
  return Object.fromEntries(
    both.edges.flatMap((e) => {
      const was = earlierId.get(e);
      const own = was === undefined ? relationOf(after, e) : relationOf(before, past.get(was)!);
      return JSON.stringify(own) === JSON.stringify(relationOf(both, e)) ? [] : [[e.id, own]];
    }),
  );
}

/** A removed card as the later version draws cards: one of another density shows other sections. */
function redrawn(card: CardData, compact: boolean): CardData {
  if (compact) {
    const { rows: _rows, stats: _stats, statsNote: _note, footer: _footer, cta: _cta, ...drawn } = card;
    return drawn;
  }
  const { tag: _tag, ...drawn } = card;
  return drawn;
}

/** A relation ends on a row only where its table still lists one. */
function landed(e: DiagramEdge, nodes: Map<string, DiagramNode>): DiagramEdge {
  const lists = (id: string, name: string | undefined) => nodes.get(id)?.card.columns?.some((c) => c.name === name) ?? true;
  const { fromColumn, toColumn, ...rest } = e;
  return { ...rest, ...(fromColumn !== undefined && lists(e.from, fromColumn) ? { fromColumn } : {}), ...(toColumn !== undefined && lists(e.to, toColumn) ? { toColumn } : {}) };
}

/** Both versions of a diagram in one, and what sets them apart. Each has to be valid, and both of one kind. */
export function compareDiagrams(earlierVersion: DiagramDraft, after: DiagramDraft): Comparison {
  if (earlierVersion.kind !== after.kind) throw new Error(`A ${earlierVersion.kind} diagram can't be compared with a ${after.kind} one`);
  const before = aligned(inUnitOf(earlierVersion, after), after);
  const earlier = new Map(before.nodes.map((n) => [n.id, n]));
  const later = new Map(after.nodes.map((n) => [n.id, n]));
  const nodeStatus: Record<string, Change> = {};
  const lanes = isLaneKind(after.kind);
  const laneOfGroup = new Map(after.nodes.flatMap((n) => (n.group === undefined ? [] : [[n.group, n.lane] as const])));

  const variant = cardVariant(after);
  const redraw = variant !== cardVariant(before);

  const nodes = weave(before.nodes, after.nodes, (n) => n.id).map((n): DiagramNode => {
    const was = earlier.get(n.id);
    if (!later.has(n.id)) {
      nodeStatus[n.id] = { status: 'removed', ...(after.kind === 'waterfall' ? { part: spanPart(before, n.id) } : {}) };
      // A group sits in one lane: one that has moved to another can't take back what it held here.
      const astray = lanes && n.group !== undefined && laneOfGroup.has(n.group) && laneOfGroup.get(n.group) !== n.lane;
      const { group: _group, ...loose } = n;
      const placed = astray ? loose : n;
      return redraw ? { ...placed, card: redrawn(n.card, variant === 'compact') } : placed;
    }
    if (!was) {
      nodeStatus[n.id] = { status: 'added' };
      return n;
    }
    const fields = nodeChanges(before, after, was, n);
    if (!fields.length) return n;
    const { columns, changed } = bothListColumns(was, n) ? columnChanges(was, n) : { columns: [], changed: [] };
    const retimed = after.kind === 'waterfall' && (settled(was.start!) !== settled(n.start!) || settled(was.duration!) !== settled(n.duration!));
    nodeStatus[n.id] = { status: 'changed', fields, ...(changed.length ? { columns: changed } : {}), ...(retimed ? { was: spanTimes(was) } : {}) };
    return changed.length ? { ...n, card: { ...n.card, columns } } : n;
  });

  const match = matchEdges(before.edges, after.edges);
  const matched = new Set(match.values());
  const moves = after.kind === 'sequence' ? reordered(before.edges, after.edges, match) : new Map<DiagramEdge, FieldChange>();
  const edgeStatus: Record<string, Change> = {};
  for (const e of after.edges) {
    const was = match.get(e);
    if (!was) {
      edgeStatus[e.id] = { status: 'added' };
      continue;
    }
    const move = moves.get(e);
    const fields = [
      ...differences(edgeFields(before, was), edgeFields(after, e)),
      ...(move ? [move] : []),
      ...moved('Phase', before, after, phaseWith(before, 'edges', was.id), phaseWith(after, 'edges', e.id)),
    ];
    if (fields.length) edgeStatus[e.id] = { status: 'changed', fields };
  }
  const drawn = new Map(nodes.map((n) => [n.id, n]));
  const ids = new Set(after.edges.map((e) => e.id));
  const earlierId = new Map<DiagramEdge, string>();
  const laterOf = new Map([...match].map(([e, was]) => [was, e]));
  // A span sits inside one other: where one is still there, only what starts it now is drawn.
  const drawable = after.kind === 'waterfall' ? before.edges.filter((e) => matched.has(e) || !later.has(e.to)) : before.edges;
  const past = drawable.map((e): DiagramEdge => {
    if (matched.has(e)) return laterOf.get(e)!;
    let id = e.id;
    while (ids.has(id)) id += '-before';
    ids.add(id);
    edgeStatus[id] = { status: 'removed' };
    const removed = landed({ ...e, id }, drawn);
    earlierId.set(removed, e.id);
    return removed;
  });
  const edges = weave(past, after.edges, (e) => e.id);

  const removedIn = (ids: readonly string[] | undefined) => (ids ?? []).filter((id) => !later.has(id));
  /** The later version's lists of nodes, each with what it held before and is gone; a list that is gone itself stays for those. */
  const withRemoved = <T extends { id: string; nodes?: string[] }>(was: readonly T[] = [], is: readonly T[] = [], keepGone: boolean): T[] => {
    const before = new Map(was.map((x) => [x.id, x]));
    const gone = keepGone ? was.flatMap((x) => (removedIn(x.nodes).length ? [{ ...x, nodes: removedIn(x.nodes) }] : [])) : [];
    const kept = is.map((x) => {
      const removed = removedIn(before.get(x.id)?.nodes);
      return removed.length ? { ...x, nodes: [...x.nodes!, ...removed] } : x;
    });
    return weave([...was.filter((x) => is.some((y) => y.id === x.id) || gone.some((y) => y.id === x.id))].map((x) => gone.find((y) => y.id === x.id) ?? x), kept, (x) => x.id);
  };
  const wanted = new Set(nodes.map((n) => n.group));
  const outer = (id: string | undefined): void => {
    const parent = before.groups?.find((g) => g.id === id)?.parent;
    if (parent === undefined || wanted.has(parent)) return;
    wanted.add(parent);
    outer(parent);
  };
  [...wanted].forEach(outer);
  const groups = weave((before.groups ?? []).filter((g) => wanted.has(g.id) || labelOf(after.groups, g.id) !== undefined), after.groups ?? [], (g) => g.id);
  const usedLanes = new Set(nodes.map((n) => n.lane));
  const laneList = weave((before.lanes ?? []).filter((l) => usedLanes.has(l.id) || labelOf(after.lanes, l.id) !== undefined), after.lanes ?? [], (l) => l.id);
  const phases = after.kind === 'sequence' ? timeBands(before, after, edges, earlierId) : withRemoved(before.phases, after.phases, true);
  const views = withRemoved(before.views, after.views, false);

  const draft: DiagramDraft = {
    ...after,
    ...(groups.length ? { groups } : {}),
    ...(laneList.length ? { lanes: laneList } : {}),
    ...(phases?.length ? { phases } : {}),
    ...(views.length ? { views } : {}),
    nodes,
    edges,
  };
  const relations = after.kind === 'database' ? ownRelations(draft, before, after, earlierId) : {};

  return {
    draft,
    changes: {
      nodes: nodeStatus,
      edges: edgeStatus,
      diagram: diagramChanges(before, after),
      ...(before.source ? { source: before.source } : {}),
      ...(Object.keys(relations).length ? { relations } : {}),
    },
  };
}

/** Ids are the author's: one may be the name of something every object has. */
export const changeOf = (changes: Record<string, Change> | undefined, id: string): Change | undefined => (changes && Object.hasOwn(changes, id) ? changes[id] : undefined);

export const isRemoved = (changes: Record<string, Change> | undefined, id: string) => changeOf(changes, id)?.status === 'removed';

/** A connection's label with the mark of what became of it; the mark alone where it has no label. */
export const markedLabel = (label: string | undefined, change: Change | undefined): string | undefined => (change ? [CHANGE_MARKS[change.status], label].filter(Boolean).join(' ') : label);

export function countChanges({ nodes, edges }: DiagramChanges): Record<ChangeStatus, number> {
  const all = [...Object.values(nodes), ...Object.values(edges)];
  return Object.fromEntries(CHANGE_STATUSES.map((s) => [s, all.filter((c) => c.status === s).length])) as Record<ChangeStatus, number>;
}
