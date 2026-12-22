import { isLaneKind, type DiagramDraft } from '@stackmap/core';
import type { Diagnostic } from '../src/index';
import { clone, edited } from './arbitraries';

type Obj = Record<string, unknown>;
type Path = (string | number)[];

const pathOf = (pointer: string): Path =>
  pointer
    .split('/')
    .slice(1)
    .map((s) => s.replaceAll('~1', '/').replaceAll('~0', '~'))
    .map((s) => (/^\d+$/.test(s) ? Number(s) : s));
export const valueAt = (v: unknown, path: Path): unknown => path.reduce<unknown>((o, k) => (o as Obj | undefined)?.[k], v);

const SAMPLES: Record<string, unknown> = { string: 'x', number: 1, int: 1, boolean: true, array: [], object: {} };
/** What an author writes where a `type` is asked for; an enum's own values are only told in the next round. */
const sample = (type: string) => SAMPLES[type] ?? 'x';

/** A removed node or edge goes from the phases and views that list it too. */
function withoutEdge(d: DiagramDraft, index: number): DiagramDraft {
  const { id } = d.edges[index]!;
  const phases = d.phases?.map((p) => (p.edges ? { ...p, edges: p.edges.filter((e) => e !== id) } : p));
  return { ...d, edges: d.edges.toSpliced(index, 1), ...(phases ? { phases } : {}) };
}
function withoutNode(d: DiagramDraft, index: number): DiagramDraft {
  const { id } = d.nodes[index]!;
  const kept = (ids: string[]) => ids.filter((n) => n !== id);
  const phases = d.phases?.map((p) => (p.nodes ? { ...p, nodes: kept(p.nodes) } : p));
  const views = d.views?.map((v) => ({ ...v, nodes: kept(v.nodes) }));
  return { ...d, nodes: d.nodes.toSpliced(index, 1), ...(phases ? { phases } : {}), ...(views ? { views } : {}) };
}
const cut = (s: string, n: number) => [...s].slice(0, n).join('');

/** Fixes that leave the choice of words or structure to the author. */
const PROSE = [
  /^split /,
  /^move the detail into an evidence note$/,
  /^merge nodes/,
  /^describe the loop/,
  /^use "(groups?|phases)" (instead|to band messages)$/,
  /^add "lanes"/,
  /^reorder the (phases|messages)/,
  /^replace "/,
  /^remove or reverse the edge/,
  /^ungroup its nodes/,
  /^remove "phases" and show/,
  /^add it to a phase's "nodes"$/,
  /^move its nodes into one lane$/,
];

type Rule = [RegExp, (m: RegExpMatchArray, at: { input: unknown; path: Path; diagnostic: Diagnostic }) => unknown[]];
const RULES: Rule[] = [
  [/^add the required "(.+)" field \((\w+)\)$/, ([, , type], { input, path }) => [edited(input, path, sample(type!))]],
  [/^make (?:the diagram|item \d+ of ".*"|".*") an? (\w+)$/, ([, type], { input, path }) => [edited(input, path, sample(type!))]],
  [/^use one of: (.+)$/, ([, values], { input, path }) => values!.split(', ').map((v) => edited(input, path, v))],
  [/^keep at most (\d+) items$/, ([, n], { input, path }) => [edited(input, path, (valueAt(input, path) as unknown[]).slice(0, Number(n)))]],
  [/^add at least (\d+) item\(s\)$/, ([, n], { input, path }) => [edited(input, path, Array.from({ length: Number(n) }, () => 'x'))]],
  [/^make ".+" (?:at most|at least) (-?[\d.e+]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n))]],
  [/^make ".+" greater than (-?[\d.e+]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n) + 1)]],
  [/^make ".+" less than (-?[\d.e+]+)$/, ([, n], { input, path }) => [edited(input, path, Number(n) - 1)]],
  [/^shorten ".+" to at most (\d+) characters$/, ([, n], { input, path }) => [edited(input, path, cut(valueAt(input, path) as string, Number(n)))]],
  [/^shorten to at most (\d+) characters$/, ([, n], { input, path, diagnostic }) => [edited(input, path, cut(diagnostic.evidence.text as string, Number(n)))]],
  [/^shorten the value at (\S+) to give the label room$/, ([, value], { input }) => [edited(input, pathOf(value!), 'x')]],
  [/^give ".+" (?:a non-empty value|visible text)$/, (_, { input, path }) => [edited(input, path, 'x')]],
  [/^use a lowercase id such as "(.+)"$/, ([, id], { input, path }) => [edited(input, path, id)]],
  [/^use an http\(s\) URL$/, (_, { input, path }) => [edited(input, path, 'https://acme.dev')]],
  [/^use a repo-relative path like "(\S+)"/, ([, file], { input, path }) => [edited(input, path, file)]],
  [
    /^rename "(.*)" to "(\w+)"$/s,
    ([, from, to], { input, path }) => {
      const value = valueAt(input, [...path, from!]);
      return [edited(edited(input, [...path, from!], undefined), [...path, to!], value)];
    },
  ],
  [
    /^move "(\w+)" into "(\w+)"(?: as "(\w+)")?$/,
    ([, key, home, as], { input, path }) => {
      const value = valueAt(input, [...path, key!]);
      const holder = (valueAt(input, [...path, home!]) ?? {}) as Obj;
      return [edited(edited(input, [...path, key!], undefined), [...path, home!], { ...holder, [as ?? key!]: value })];
    },
  ],
  [
    /^move "(\w+)" up to the enclosing object$/,
    ([, key], { input, path }) => {
      const up = typeof path.at(-1) === 'number' ? path.slice(0, -2) : path.slice(0, -1);
      return [edited(edited(input, [...path, key!], undefined), [...up, key!], valueAt(input, [...path, key!]))];
    },
  ],
  [/^remove "(.*)" \(not valid here; allowed: .*\)$/s, ([, key], { input, path }) => [edited(input, [...path, key!], undefined)]],
  [/^use "(\w[\w-]*)"$/, ([, id], { input, path }) => [edited(input, path, id)]],
  [/^rename to a unique id, e\.g\. "(.+)"$/, ([, id], { input, path }) => [edited(input, path, id)]],
  [/^remove the (?:duplicate|group|lane|phase|view)$/, (_, { input, path }) => [edited(input, path.slice(0, 2), undefined)]],
  [/^remove the node$/, (_, { input, path }) => [withoutNode(input as DiagramDraft, path[1] as number)]],
  [/^remove the edge$/, (_, { input, path }) => [withoutEdge(input as DiagramDraft, path[1] as number)]],
  [
    /^remove "(parent|group)" or add group "(.+)"$/,
    ([, , id], { input, path }) => [edited(input, path, undefined), { ...(input as Obj), groups: [...((input as DiagramDraft).groups ?? []), { id, label: 'x' }] }],
  ],
  [/^add lane "(.+)"$/, ([, id], { input }) => [{ ...(input as Obj), lanes: [...(input as DiagramDraft).lanes!, { id, label: 'x' }] }]],
  [
    /^add node "(.+)" or remove the edge$/,
    ([, id], { input, path }) => {
      const d = input as DiagramDraft;
      const lane = isLaneKind(d.kind) ? d.lanes?.[0]?.id : undefined;
      const type = d.kind === 'lifecycle' ? 'active' : 'service';
      return [{ ...d, nodes: [...d.nodes, { id, type, ...(lane ? { lane } : {}), card: { title: 'x' } }] }, withoutEdge(d, path[1] as number)];
    },
  ],
  [/^remove "(.+)" from the (?:phase|view)$/, (_, { input, path }) => [edited(input, path, undefined)]],
  [/^remove "parent" from one of: (.+)$/, ([, ids], { input }) => ids!.split(', ').map((id) => edited(input, ['groups', (input as DiagramDraft).groups!.findIndex((g) => g.id === id), 'parent'], undefined))],
  [
    /^merge the two rows into one/,
    (_, { input, path, diagnostic }) => {
      const first = pathOf(diagnostic.evidence.first as string).slice(0, -1);
      const values = [first, path.slice(0, -1)].map((p) => (valueAt(input, p) as { value: string }).value);
      return [edited(edited(input, [...first, 'value'], [...new Set(values)].join(', ')), path.slice(0, -1), undefined)];
    },
  ],
  [/^give the second row its own label$/, (_, { input, path }) => [edited(input, path, 'own')]],
  [/^add "stats"$/, (_, { input, path }) => [edited(input, [...path.slice(0, -1), 'stats'], [{ value: '1', label: 'x' }])]],
  [
    /^move (?:the note|it) into a card row$/,
    (_, { input, path }) => {
      const card = path.slice(0, -1);
      const rows = (valueAt(input, [...card, 'rows']) ?? []) as unknown[];
      return [edited(edited(input, path, undefined), [...card, 'rows'], [...rows, { label: 'own', value: 'x' }])];
    },
  ],
  [/^move the detail into a card row$/, (_, { input, path }) => [edited(input, path, 'x')]],
  [/^add "left" or "right"$/, (_, { input, path }) => ['left', 'right'].map((side) => edited(input, [...path, side], { text: 'x' }))],
  [
    /^add an edge to or from "(.+)"$/,
    ([, id], { input }) => {
      const d = input as DiagramDraft;
      const other = d.nodes.find((n) => n.id !== id)?.id ?? 'elsewhere';
      return [[id, other], [other, id]].map(([from, to]) => ({ ...d, edges: [...d.edges, { id: 'added', from, to }] }));
    },
  ],
  [/^merge "(.+)" into ".+" \(one label for both\)$/, (_, { input, path }) => [withoutEdge(input as DiagramDraft, path[1] as number)]],
  [
    /^mark the feedback edge "kind": "async"$/,
    (_, { input, diagnostic }) => {
      const d = input as DiagramDraft;
      const members = diagnostic.evidence.nodes as string[];
      return [{ ...d, edges: d.edges.map((e) => (members.includes(e.from) && members.includes(e.to) ? { ...e, kind: 'async' } : e)) }];
    },
  ],
  [/^list the node ids this view focuses$/, (_, { input, path }) => [edited(input, path, [(input as DiagramDraft).nodes[0]!.id])]],
  [/^set "(group|lane)": "(.+)"(?: on its nodes)?$/, ([, key, id], { input, path }) => [edited(input, [...(path[0] === 'nodes' ? path : ['nodes', 0]), key!], id)]],
  [/^remove "density" to use full cards$/, (_, { input }) => [edited(input, ['density'], undefined)]],
  [/^set "density": "compact"$/, (_, { input }) => [edited(input, ['density'], 'compact')]],
  [
    /^list the (nodes|edges) this phase spans in/,
    ([, key], { input, path }) => {
      const d = input as DiagramDraft;
      const taken = new Set(d.phases!.flatMap((p) => p[key as 'nodes' | 'edges'] ?? []));
      const free = d[key as 'nodes' | 'edges'].find((x) => !taken.has(x.id));
      return free ? [edited(input, [...path, key!], [free.id])] : [];
    },
  ],
  [
    /^remove "(.+)" from one of the two phases$|^remove "(.+)" from its phase$/,
    ([, one, its], { input }) => {
      const d = input as DiagramDraft;
      const id = one ?? its!;
      const key = d.kind === 'sequence' ? 'edges' : 'nodes';
      const holders = d.phases!.flatMap((p, i) => (p[key]?.includes(id) ? [i] : []));
      return (one ? holders : [holders]).map((out) => ({ ...d, phases: d.phases!.map((p, i) => ([out].flat().includes(i) ? { ...p, [key]: p[key]!.filter((x) => x !== id) } : p)) }));
    },
  ],
  [/^list only messages after "(.+)" in ".+"$/, ([, last], { input, path }) => {
    const d = input as DiagramDraft;
    const row = new Map(d.edges.map((e, i) => [e.id, i]));
    return [edited(input, [...path, 'edges'], (valueAt(input, [...path, 'edges']) as string[]).filter((e) => row.get(e)! > row.get(last!)!))];
  }],
  [
    /^add (".+") to the (phase|group)$/,
    ([, ids, home], { input, path, diagnostic }) => {
      const list = [...ids!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
      if (home === 'phase') return [edited(input, path, [...(valueAt(input, path) as string[]), ...list])];
      const d = input as DiagramDraft;
      return [{ ...d, nodes: d.nodes.map((n) => (list.includes(n.id) ? { ...n, group: diagnostic.evidence.id } : n)) }];
    },
  ],
  [/^add the call from "(.+)" to "(.+)" before it$/, ([, from, to], { input, path }) => {
    const d = clone(input) as DiagramDraft;
    d.edges.splice(path[1] as number, 0, { id: 'added', from: from!, to: to! });
    return [d];
  }],
  [/^remove "kind": "return" if it is a call of its own$/, (_, { input, path }) => [edited(input, [...path, 'kind'], undefined)]],
  [/^mark it "kind": "return" if it loops back on purpose$/, (_, { input, path }) => [edited(input, [...path, 'kind'], 'return')]],
  [/^put "(.+)" in a phase$/, ([, id], { input }) => (input as DiagramDraft).phases!.map((_p, i) => edited(input, ['phases', i, 'nodes'], [...((input as DiagramDraft).phases![i]!.nodes ?? []), id]))],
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

/** `input` after each way of taking `fix`, or null for advice only an author can turn into an edit. */
export function applyFix(input: unknown, diagnostic: Diagnostic, fix: string): unknown[] | null {
  const path = pathOf(diagnostic.subject);
  for (const [pattern, apply] of RULES) {
    const m = fix.match(pattern);
    if (m) return apply(m, { input, path, diagnostic });
  }
  if (PROSE.some((p) => p.test(fix))) return null;
  throw new Error(`no way to apply ${JSON.stringify(fix)} (${diagnostic.code})`);
}
