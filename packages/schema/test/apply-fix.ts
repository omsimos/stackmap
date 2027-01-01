import { isLaneKind, type DiagramDraft, type DiagramNode } from '@stackmap/core';
import { buildJsonSchema } from '../src/schema';
import type { Diagnostic } from '../src/index';
import { clone, edited } from './arbitraries';

type Obj = Record<string, unknown>;
type Path = (string | number)[];
type Listed = 'nodes' | 'edges';

export const pathOf = (pointer: string): Path =>
  pointer
    .split('/')
    .slice(1)
    .map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'))
    .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
export const valueAt = (v: unknown, path: Path): unknown => path.reduce<unknown>((o, k) => (o as Obj | undefined)?.[k], v);
const cut = (s: string, n: number) => [...s].slice(0, n).join('');
const quoted = (s: string) => [...s.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
const without = <T>(items: T[], out: T) => items.filter((x) => x !== out);

type JsonSchema = { type?: string; enum?: unknown[]; pattern?: string; minItems?: number; required?: string[]; properties?: Record<string, JsonSchema>; items?: JsonSchema };
const schemaAt = (path: Path) => path.reduce<JsonSchema | undefined>((s, k) => (typeof k === 'number' ? s?.items : s?.properties?.[k]), buildJsonSchema() as JsonSchema);
/** The least an author can write where a value of this schema is asked for. */
function least(schema: JsonSchema | undefined): unknown {
  if (schema?.enum) return schema.enum[0];
  if (schema?.type === 'object') return Object.fromEntries((schema.required ?? []).map((k) => [k, least(schema.properties![k])]));
  if (schema?.type === 'array') return Array.from({ length: schema.minItems ?? 0 }, () => least(schema.items));
  if (schema?.type === 'integer' || schema?.type === 'number') return 1;
  if (schema?.type === 'boolean') return true;
  return ['x', 'https://acme.dev'].find((s) => new RegExp(schema?.pattern ?? '', 'u').test(s));
}

/** Advice on what the diagram should show, which takes its author to follow. */
const EDITORIAL = [/^split it into an overview/, /^split it into one diagram per/, /^merge nodes/];

/** Fixes that leave a choice to the author, who only needs one of the ways to work. */
const CHOICES = [
  /^set "(group|lane)": ".+" on its nodes$/,
  /^list the /,
  /^replace "/,
  /^reorder the /,
  /^remove or reverse the edges? that feeds? back$/,
  /^mark the feedback edges? /,
  /^add an edge to or from/,
  /^add it to a phase's "nodes"$/,
  /^ungroup its nodes and add them to a phase$/,
  /^move its nodes into one lane$/,
];
export const leavesChoice = (fix: string) => CHOICES.some((c) => c.test(fix));

const node = (d: DiagramDraft, id: string, change: (n: DiagramNode) => DiagramNode): DiagramDraft => {
  const at = d.nodes.findIndex((n) => n.id === id);
  return { ...d, nodes: d.nodes.map((n, i) => (i === at ? change(n) : n)) };
};
const withNote = (n: DiagramNode): DiagramNode => ({ ...n, evidence: n.evidence?.length ? n.evidence.with(0, { ...n.evidence[0]!, note: 'x' }) : [{ file: 'src/api.ts', note: 'x' }] });
const withRow = (n: DiagramNode, label: string, value: string): DiagramNode => ({ ...n, card: { ...n.card, rows: [...(n.card.rows ?? []), { label, value }] } });
const ungrouped = ({ group: _, ...n }: DiagramNode): DiagramNode => n;
const unlaned = ({ lane: _, ...n }: DiagramNode): DiagramNode => n;
const inPhase = (d: DiagramDraft, i: number, ids: string[]): DiagramDraft => ({ ...d, phases: d.phases!.map((p, j) => (i === j ? { ...p, nodes: [...(p.nodes ?? []), ...ids] } : p)) });
const orders = <T>(items: T[]): T[][] => (items.length < 2 ? [items] : items.flatMap((x, i) => orders(items.toSpliced(i, 1)).map((rest) => [x, ...rest])));

/** Carries out what a removal says has to go along: `and "n" from phase "p"`, `and view "v", which lists nothing else`. */
function alongWith(d: DiagramDraft, tail: string): DiagramDraft {
  for (const [, id, list, name] of tail.matchAll(/ and (?:"([^"]+)" from )?(phase|view) "([^"]+)"/g)) {
    if (list === 'view') d = { ...d, views: id ? d.views!.map((v) => (v.id === name ? { ...v, nodes: without(v.nodes, id) } : v)) : d.views!.filter((v) => v.id !== name) };
    else if (!id) d = { ...d, phases: d.phases!.filter((p) => p.id !== name) };
    else d = { ...d, phases: d.phases!.map((p) => (p.id === name ? { ...p, ...(p.nodes ? { nodes: without(p.nodes, id) } : {}), ...(p.edges ? { edges: without(p.edges, id) } : {}) } : p)) };
  }
  return d;
}
const withoutEdge = (d: DiagramDraft, index: number, tail = '') => alongWith({ ...d, edges: d.edges.toSpliced(index, 1) }, tail);

/** Edges that lead back to a node still being followed, taken in document order: without them nothing goes round. */
function feedback(d: DiagramDraft, members: string[]): number[] {
  const inside = d.edges.flatMap((e, i) => (e.kind !== 'async' && e.kind !== 'return' && e.from !== e.to && members.includes(e.from) && members.includes(e.to) ? [{ ...e, i }] : []));
  const [open, done, back] = [new Set<string>(), new Set<string>(), [] as number[]];
  const follow = (id: string) => {
    open.add(id);
    for (const e of inside.filter((x) => x.from === id)) {
      if (open.has(e.to)) back.push(e.i);
      else if (!done.has(e.to)) follow(e.to);
    }
    open.delete(id);
    done.add(id);
  };
  for (const id of members) if (!done.has(id)) follow(id);
  return back;
}

interface At {
  input: unknown;
  path: Path;
  diagnostic: Diagnostic;
  d: DiagramDraft;
}
type Rule = [RegExp, (m: string[], at: At) => unknown[]];

/** A key that moves takes its value along, or one of the type the fix asks for. */
function moved({ input, path }: At, key: string, home: Path, as: string, tail: string): unknown {
  const type = / and make it an? (\w+)/.exec(tail)?.[1];
  const value = type ? least(schemaAt([...home, as])) : valueAt(input, [...path, key]);
  const gone = edited(input, [...path, key], undefined);
  const holder = (valueAt(gone, home) ?? {}) as Obj;
  const given = Object.fromEntries([...tail.matchAll(/ and give "\w+" a "(\w+)"/g)].map(([, f]) => [f!, least(schemaAt([...home, f!]))]));
  return edited(gone, home, { ...holder, ...given, [as]: value });
}

const RULES: Rule[] = [
  [/^add the required "(.+)" field \((\w+)\)$/, (_, { input, path }) => [edited(input, path, least(schemaAt(path)))]],
  [/^make (?:the diagram|item \d+ of ".*"|".*") an? (\w+)$/, (_, { input, path }) => [edited(input, path, least(schemaAt(path)))]],
  [/^use one of: (.+)$/, ([, values], { input, path }) => values!.split(', ').map((v) => edited(input, path, v))],
  [/^keep at most (\d+) items$/, ([, n], { input, path }) => [edited(input, path, (valueAt(input, path) as unknown[]).slice(0, Number(n)))]],
  [/^add at least (\d+) item\(s\)$/, (_, { input, path }) => [edited(input, path, least(schemaAt(path)))]],
  [/^make ".+" (?:at most|at least) (-?[\d.e+]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n))]],
  [/^make ".+" greater than (-?[\d.e+]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n) + 1)]],
  [/^make ".+" less than (-?[\d.e+]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n) - 1)]],
  [/^shorten ".+" to at most (\d+) characters$/, ([, n], { input, path }) => [edited(input, path, cut(valueAt(input, path) as string, Number(n)))]],
  [/^shorten to at most (\d+) characters$/, ([, n], { input, path, diagnostic }) => [edited(input, path, cut(diagnostic.evidence.text as string, Number(n)))]],
  [
    /^shorten to at most (\d+) characters, in the relations that name it too$/,
    ([, n], { input, path, diagnostic }) => {
      const name = diagnostic.evidence.text as string;
      const after = edited(input, path, cut(name, Number(n))) as DiagramDraft;
      const { id } = after.nodes[path[1] as number]!;
      const renamed = (table: string, column: string | undefined) => (table === id && column === name ? cut(name, Number(n)) : column);
      return [{ ...after, edges: after.edges.map((e) => ({ ...e, ...(e.fromColumn ? { fromColumn: renamed(e.from, e.fromColumn) } : {}), ...(e.toColumn ? { toColumn: renamed(e.to, e.toColumn) } : {}) })) }];
    },
  ],
  [/^shorten the (?:value|type) at (\S+) to give the (?:label|name) room$/, ([, value], { input }) => [edited(input, pathOf(value!), cut((valueAt(input, pathOf(value!)) as string).trim(), 1))]],
  [/^give ".+" (?:a non-empty value|visible text)$/, (_, { input, path }) => [edited(input, path, 'x')]],
  [/^use a lowercase id such as "(.+)"$/, ([, id], { input, path }) => [edited(input, path, id)]],
  [/^use an http\(s\) URL$/, (_, { input, path }) => [edited(input, path, 'https://acme.dev')]],
  [/^use a repo-relative path like "(\S+)"/, ([, file], { input, path }) => [edited(input, path, file)]],
  [/^rename "(.*)" to "(\w+)"((?: and .*)?)$/s, ([, from, to, tail], at) => [moved(at, from!, at.path, to!, tail!)]],
  [/^move "(\w+)" into "(\w+)"(?: as "(\w+)")?((?: and .*)?)$/, ([, key, home, as, tail], at) => [moved(at, key!, [...at.path, home!], as ?? key!, tail!)]],
  [
    /^move "(\w+)" up to the enclosing object((?: and .*)?)$/,
    ([, key, tail], at) => {
      const up = typeof at.path.at(-1) === 'number' ? at.path.slice(0, -2) : at.path.slice(0, -1);
      if (Object.hasOwn(valueAt(at.input, up) as Obj, key!)) throw new Error(`"${key}" is taken there, by a value of its own`);
      return [moved(at, key!, up, key!, tail!)];
    },
  ],
  [/^remove "(.*)" \(not valid here; allowed: .*\)$/s, ([, key], { input, path }) => [edited(input, [...path, key!], undefined)]],
  [/^use "(\w[\w-]*)"$/, ([, id], { input, path }) => [edited(input, path, id)]],
  [/^rename to a unique id, e\.g\. "(.+)"$/, ([, id], { input, path }) => [edited(input, path, id)]],
  [/^remove the (?:duplicate|group|lane|phase|view)$/, (_, { input, path }) => [edited(input, path.slice(0, 2), undefined)]],
  [/^remove the node((?: and .*)?)$/, ([, tail], { d, path }) => [alongWith({ ...d, nodes: d.nodes.toSpliced(path[1] as number, 1) }, tail!)]],
  [/^remove the edge((?: and .*)?)$/, ([, tail], { d, path }) => [withoutEdge(d, path[1] as number, tail)]],
  [/^merge "(.+)" into ".+" \(one label for both\)((?: and .*)?)$/, ([, , tail], { d, path }) => [withoutEdge(d, path[1] as number, tail)]],
  [
    /^describe the loop in (a card row|an evidence note) instead((?: and .*)?)$/,
    ([, where, tail], { d, path }) => [node(withoutEdge(d, path[1] as number, tail), d.edges[path[1] as number]!.from, (n) => (where === 'a card row' ? withRow(n, 'Loop', 'x') : withNote(n)))],
  ],
  [/^remove "(?:parent|group)" or add group "(.+)"$/, ([, id], { input, path, d }) => [edited(input, path, undefined), { ...d, groups: [...(d.groups ?? []), { id, label: 'x' }] }]],
  [/^add lane "(.+)"$/, ([, id], { d }) => [{ ...d, lanes: [...d.lanes!, { id, label: 'x' }] }]],
  [
    /^add node "(.+?)" or remove the edge((?: and .*)?)$/,
    ([, id, tail], { d, path }) => {
      const lane = isLaneKind(d.kind) ? d.lanes?.[0]?.id : undefined;
      const type = d.kind === 'lifecycle' ? 'active' : d.kind === 'database' ? 'table' : 'service';
      return [{ ...d, nodes: [...d.nodes, { id, type, ...(lane ? { lane } : {}), ...(d.kind === 'waterfall' ? { start: 0, duration: 0 } : {}), card: { title: 'x' } }] }, withoutEdge(d, path[1] as number, tail)];
    },
  ],
  [/^remove "(.+)" from the (?:phase|view)$/, ([, id], { input, path }) => [edited(input, path.slice(0, -1), without(valueAt(input, path.slice(0, -1)) as string[], id!))]],
  [/^remove "parent" from one of: (.+)$/, ([, ids], { input, d }) => ids!.split(', ').map((id) => edited(input, ['groups', d.groups!.findIndex((g) => g.id === id), 'parent'], undefined))],
  [
    /^merge the two rows into one/,
    (_, { input, path, diagnostic }) => {
      const first = pathOf(diagnostic.evidence.first as string).slice(0, -1);
      const values = [first, path.slice(0, -1)].map((p) => (valueAt(input, p) as { value: string }).value);
      return [edited(edited(input, [...first, 'value'], [...new Set(values)].join(', ')), path.slice(0, -1), undefined)];
    },
  ],
  [/^remove the second column$/, (_, { input, path }) => [edited(input, path.slice(0, -1), undefined)]],
  [/^add column "(.+)" to "(.+)"$/, ([, name, table], { d }) => [node(d, table!, (n) => ({ ...n, card: { ...n.card, columns: [...n.card.columns!, { name: name! }] } }))]],
  [/^give the second (?:row its own label|column its own name)$/, (_, { input, path }) => [edited(input, path, `own ${path.at(-2)}`)]],
  [/^add "stats"$/, (_, { input, path }) => [edited(input, [...path.slice(0, -1), 'stats'], [{ value: '1', label: 'x' }])]],
  [/^move (?:the note|it) into a card row$/, (_, { input, path }) => [edited(edited(input, path, undefined), path.slice(0, 2), withRow(valueAt(edited(input, path, undefined), path.slice(0, 2)) as DiagramNode, 'Note', valueAt(input, path) as string))]],
  [
    /^move the detail into (a card row|an evidence note)$/,
    ([, where], { input, path, diagnostic }) => {
      const rest = edited(input, path, diagnostic.evidence.maxChars ? cut(diagnostic.evidence.text as string, diagnostic.evidence.maxChars as number) : undefined);
      const n = valueAt(rest, path.slice(0, 2)) as DiagramNode;
      return [edited(rest, path.slice(0, 2), where === 'a card row' ? withRow(n, 'Detail', 'x') : withNote(n))];
    },
  ],
  [/^add "left" or "right"$/, (_, { input, path }) => ['left', 'right'].map((side) => edited(input, [...path, side], { text: 'x' }))],
  [
    /^add an edge to or from "(.+)"$/,
    ([, id], { d }) => d.nodes.filter((n) => n.id !== id).flatMap((n) => [[id!, n.id], [n.id, id!]]).map(([from, to]) => ({ ...d, edges: [...d.edges, { id: 'added', from, to }] })),
  ],
  [
    /^remove or reverse the edge(s?) that feeds? back$/,
    ([, all], { d, diagnostic }) => {
      const back = feedback(d, diagnostic.evidence.nodes as string[]);
      const sets = all ? [back] : back.map((i) => [i]);
      return sets.flatMap((set) => [
        { ...d, edges: d.edges.filter((_, i) => !set.includes(i)) },
        { ...d, edges: d.edges.map((e, i) => (set.includes(i) ? { ...e, from: e.to, to: e.from } : e)) },
      ]);
    },
  ],
  [
    /^mark the feedback edge(s?) "kind": "async"$/,
    ([, all], { d, diagnostic }) => {
      const back = feedback(d, diagnostic.evidence.nodes as string[]);
      return (all ? [back] : back.map((i) => [i])).map((set) => ({ ...d, edges: d.edges.map((e, i) => (set.includes(i) ? { ...e, kind: 'async' } : e)) }));
    },
  ],
  [/^list the node ids this view focuses$/, (_, { input, path, d }) => d.nodes.map((n) => edited(input, path, [n.id]))],
  [/^set "lane": "([^"]+)"$/, ([, lane], { input, path }) => [edited(input, [...path, 'lane'], lane)]],
  [/^set "group": "(.+)" on its nodes$/, ([, group], { d }) => d.nodes.map((n) => ({ ...d, nodes: d.nodes.map((m) => (m === n ? { ...m, group } : m)) }))],
  [/^set "lane": "(.+)" on its nodes$/, ([, lane], { d }) => d.nodes.map((n) => ({ ...d, nodes: d.nodes.map((m) => (m === n || (n.group !== undefined && m.group === n.group) ? { ...m, lane } : m)) }))],
  [/^remove "density" to use full cards$/, (_, { input }) => [edited(input, ['density'], undefined)]],
  [/^set "density": "compact"$/, (_, { input }) => [edited(input, ['density'], 'compact')]],
  [/^list the (nodes|edges) this phase spans in/, ([, key], { input, path, d }) => d[key as Listed].map((x) => edited(input, [...path, key!], [x.id]))],
  [
    /^replace "(nodes|edges)" with the "(nodes|edges)" this phase spans$/,
    ([, out, key], { input, path, d }) => {
      const phase = d.phases![path[1] as number]!;
      const lists = phase[key as Listed]?.length ? [phase[key as Listed]] : d[key as Listed].map((x) => [x.id]);
      return lists.map((ids) => edited(edited(input, ['phases', path[1]!, out!], undefined), ['phases', path[1]!, key!], ids));
    },
  ],
  [
    /^remove "([^"]+)" from (one of the two phases|its phase|phase "([^"]+)")$/,
    ([, id, where, name], { d, path }) => {
      const key: Listed = d.kind === 'sequence' ? 'edges' : 'nodes';
      const holders = d.phases!.flatMap((p, i) => (p[key]?.includes(id!) && (!name || p.id === name) ? [i] : []));
      const named = holders.includes(path[1] as number) ? [path[1] as number] : holders.slice(0, 1);
      const sets = where === 'one of the two phases' ? holders.map((i) => [i]) : [name ? named : holders];
      return sets.map((set) => ({ ...d, phases: d.phases!.map((p, i) => (set.includes(i) ? { ...p, [key]: without(p[key]!, id!) } : p)) }));
    },
  ],
  [
    /^list only messages after "(.+)" in ".+"$/,
    ([, last], { input, path, d }) => {
      const row = (id: string) => d.edges.findIndex((e) => e.id === id);
      return [edited(input, [...path, 'edges'], d.phases![path[1] as number]!.edges!.filter((e) => row(e) > row(last!)))];
    },
  ],
  [/^reorder the phases(?: to follow the messages)?$/, (_, { d }) => orders(d.phases!).map((phases) => ({ ...d, phases }))],
  [
    /^reorder the messages so the band is contiguous$/,
    (_, { d, path, diagnostic }) => {
      const out = new Set(diagnostic.evidence.unlisted as string[]);
      const [first, last] = [d.edges.findIndex((e) => out.has(e.id)), d.edges.findLastIndex((e) => out.has(e.id))];
      const listed = new Set(d.phases![path[1] as number]!.edges);
      const rows = d.edges.flatMap((e, i) => (listed.has(e.id) ? [i] : []));
      const [from, to] = [Math.min(first, ...rows), Math.max(last, ...rows) + 1];
      const span = d.edges.slice(from, to);
      const [others, own] = [span.filter((e) => out.has(e.id)), span.filter((e) => !out.has(e.id))];
      return Array.from({ length: 2 ** others.length }, (_, bits) => {
        const [before, after] = [others.filter((_e, i) => bits & (1 << i)), others.filter((_e, i) => !(bits & (1 << i)))];
        return { ...d, edges: [...d.edges.slice(0, from), ...before, ...own, ...after, ...d.edges.slice(to)] };
      });
    },
  ],
  [/^add (".+") to the phase$/, ([, ids], { input, path }) => [edited(input, path, [...(valueAt(input, path) as string[]), ...quoted(ids!)])]],
  [/^add (".+") to the group$/, ([, ids], { d, diagnostic }) => {
    const { id: group } = diagnostic.evidence;
    const lane = d.nodes.find((n) => n.group === group && n.lane !== undefined)?.lane;
    return [{ ...d, nodes: d.nodes.map((n) => (quoted(ids!).includes(n.id) && n.lane === lane ? { ...n, group } : n)) }];
  }],
  [/^split the group into neighbouring steps$/, (_, { d, diagnostic }) => {
    const inGroup = d.nodes.filter((n) => n.group === diagnostic.evidence.id);
    const own = new Map(inGroup.slice(1).map((n, i) => [n, `part-${i}`]));
    return [{ ...d, groups: [...d.groups!, ...[...own.values()].map((id) => ({ id, label: 'x' }))], nodes: d.nodes.map((n) => (own.has(n) ? { ...n, group: own.get(n) } : n)) }];
  }],
  [/^split it into one group per lane$/, (_, { d, diagnostic }) => {
    const [, ...rest] = diagnostic.evidence.lanes as string[];
    const part = (n: DiagramNode) => (n.group === diagnostic.evidence.id && rest.includes(n.lane!) ? { ...n, group: `part-${n.lane}` } : n);
    return [{ ...d, groups: [...d.groups!, ...rest.map((l) => ({ id: `part-${l}`, label: 'x' }))], nodes: d.nodes.map(part) }];
  }],
  [/^move its nodes into one lane$/, (_, { d, diagnostic }) => (diagnostic.evidence.lanes as string[]).map((lane) => ({ ...d, nodes: d.nodes.map((n) => (n.group === diagnostic.evidence.id ? { ...n, lane } : n)) }))],
  [/^add the call from "(.+)" to "(.+)" before it$/, ([, from, to], { d, path }) => [{ ...d, edges: d.edges.toSpliced(path[1] as number, 0, { id: 'added', from: from!, to: to! }) }]],
  [/^remove "kind": "return" if it is a call of its own$/, (_, { input, path }) => [edited(input, [...path, 'kind'], undefined)]],
  [/^mark it "kind": "return" if it loops back on purpose$/, (_, { input, path }) => [edited(input, [...path, 'kind'], 'return')]],
  [/^put "(.+)" in a phase$/, ([, id], { d }) => d.phases!.map((_, i) => inPhase(d, i, [id!]))],
  [/^add it to a phase's "nodes"$/, (_, { d, diagnostic }) => d.phases!.map((_, i) => inPhase(d, i, [diagnostic.evidence.id as string]))],
  [/^ungroup its nodes and add them to a phase$/, (_, { d, diagnostic }) => {
    const members = d.nodes.filter((n) => n.group === diagnostic.evidence.id);
    const nodes = d.nodes.map((n) => (members.includes(n) ? ungrouped(n) : n));
    const placed = new Set([...nodes.filter((n) => n.group !== undefined).map((n) => n.id), ...d.phases!.flatMap((p) => p.nodes ?? [])]);
    return d.phases!.map((_, i) => inPhase({ ...d, nodes }, i, members.map((n) => n.id).filter((id) => !placed.has(id))));
  }],
  [/^remove "phases" and show the stages as groups$/, (_, { d }) => {
    const { phases, ...rest } = d;
    const nodes = d.nodes.map((n) => {
      const stage = phases!.findIndex((p) => p.nodes?.includes(n.id));
      return n.group === undefined && stage >= 0 ? { ...n, group: `stage-${stage}` } : n;
    });
    const stages = phases!.map((p, i) => ({ id: `stage-${i}`, label: p.label })).filter((g) => nodes.some((n) => n.group === g.id));
    return [{ ...rest, groups: [...(d.groups ?? []), ...stages], nodes }];
  }],
  [/^add "(start|duration)": /, ([, field], { input, path }) => [edited(input, [...path, field!], 0)]],
  [/^set "(?:start|duration)" to ([\d.e+-]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n))]],
  [
    /^add ([\d.e+-]+) to the "start" of "(.+)" and of every span inside it$/,
    ([, late, id], { d }) => {
      const moved = new Set([id!]);
      for (const from of moved) for (const e of d.edges) if (e.from === from && d.edges.find((x) => x.to === e.to) === e) moved.add(e.to);
      return [{ ...d, nodes: d.nodes.map((n) => (moved.has(n.id) && n.start !== undefined ? { ...n, start: n.start + Number(late) } : n)) }];
    },
  ],
  [/^mark the edge ".+" "kind": "async" if nothing waits for it$/, (_, { input, diagnostic }) => [edited(input, [...pathOf(diagnostic.evidence.edge as string), 'kind'], 'async')]],
  [/^subtract ([\d.e+-]+) from every "start"$/, ([, n], { d }) => [{ ...d, nodes: d.nodes.map((x) => (typeof x?.start === 'number' ? { ...x, start: x.start - Number(n) } : x)) }]],
  [/^use "group" instead$/, (_, { d, path }) => {
    const n = d.nodes[path[1] as number]!;
    const groups = d.groups?.some((g) => g.id === n.lane) ? d.groups : [...(d.groups ?? []), { id: n.lane!, label: 'x' }];
    return [{ ...d, groups, nodes: d.nodes.with(path[1] as number, { ...unlaned(n), group: n.lane! }) }];
  }],
  [/^use "groups" instead$/, (_, { d }) => {
    const { lanes, ...rest } = d;
    const own = lanes!.filter((l, i) => !d.groups?.some((g) => g.id === l.id) && lanes!.findIndex((x) => x.id === l.id) === i).map((l) => ({ id: l.id, label: l.label }));
    return [{ ...rest, groups: [...(d.groups ?? []), ...own], nodes: d.nodes.map((n) => (lanes!.some((l) => l.id === n.lane) ? { ...unlaned(n), group: n.lane! } : n)) }];
  }],
  [/^use "phases" to band messages$/, (_, { d }) => {
    const { groups: _groups, ...rest } = d;
    const band = d.phases || !d.edges.length ? {} : { phases: [{ id: 'band', label: 'x', edges: [d.edges[0]!.id] }] };
    return [{ ...rest, ...band, nodes: d.nodes.map(ungrouped) }];
  }],
  [/^remove "groups" and the "group" of its nodes$/, (_, { d }) => {
    const { groups: _groups, ...rest } = d;
    return [{ ...rest, nodes: d.nodes.map(ungrouped) }];
  }],
  [/^add "lanes": \[.*\] and set each node's "lane"$/, (_, { d }) => [{ ...d, lanes: [{ id: 'added', label: 'x' }], nodes: d.nodes.map((n) => ({ ...n, lane: 'added' })) }]],
  [
    /^remove "([^"]*)"$/s,
    ([, key], { input, path }) => {
      const holder = valueAt(input, path);
      const own = holder !== null && typeof holder === 'object' && Object.hasOwn(holder, key!);
      const at = own ? [...path, key!] : path.slice(0, path.lastIndexOf(key!) + 1);
      return [edited(input, at, undefined)];
    },
  ],
];

/** `input` after each way of doing exactly what `fix` says, or null for advice only an author can turn into an edit. */
export function applyFix(input: unknown, diagnostic: Diagnostic, fix: string): unknown[] | null {
  const path = pathOf(diagnostic.subject);
  for (const [pattern, apply] of RULES) {
    const m = pattern.exec(fix);
    if (m) return apply([...m] as string[], { input, path, diagnostic, d: input as DiagramDraft });
  }
  if (EDITORIAL.some((p) => p.test(fix))) return null;
  throw new Error(`no way to apply ${JSON.stringify(fix)} (${diagnostic.code})`);
}
