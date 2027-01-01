import {
  assignColumns,
  backEdges,
  cardVariant,
  hasGroups,
  INFRA_TYPES,
  isCompactKind,
  isLaneKind,
  phaseViolations,
  STATE_TYPES,
  TABLE_TYPES,
  type CardVariant,
  type DiagramDraft,
  type DiagramKind,
  type DiagramNode,
  type DiagramPhase,
  type NodeType,
} from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { LIMITS } from '../schema';
import { showsAll, takesRow } from './card-fit';
import { lanesOfGroup, numbered, phaseCanTake, phaseLists, stagedNodes, timeBands } from './fix-limits';
import { cycles } from './semantics';
import { timeDiagnostics, waterfallDiagnostics } from './waterfall';

const error = (code: string, subject: string, message: string, evidence: Record<string, unknown>, allowedFixes: string[]): Diagnostic => ({
  code,
  severity: 'error',
  subject,
  message,
  evidence,
  allowedFixes,
});
const warning = (...finding: Parameters<typeof error>): Diagnostic => ({ ...error(...finding), severity: 'warning' });

// The state a component most often stands for, and back: the fix names a concrete type, not just the list.
const STATE_FOR: Partial<Record<NodeType, NodeType>> = { client: 'start', external: 'neutral', security: 'decision', queue: 'waiting' };
const INFRA_FOR: Partial<Record<NodeType, NodeType>> = { table: 'database', join: 'database', lookup: 'database', view: 'database', start: 'client', active: 'service', waiting: 'queue', decision: 'security', success: 'service', failure: 'external', neutral: 'external' };

export const nodeTypes = (kind: DiagramKind): readonly NodeType[] => (kind === 'lifecycle' ? STATE_TYPES : kind === 'database' ? TABLE_TYPES : INFRA_TYPES);
/** The type of this kind that comes closest to one of another. */
const nearestType = (kind: DiagramKind, type: NodeType): NodeType | undefined => (kind === 'database' ? 'table' : (kind === 'lifecycle' ? STATE_FOR : INFRA_FOR)[type]);

const SECTIONS = ['rows', 'columns', 'stats', 'statsNote', 'footer', 'cta'] as const;
const SHOWN: Record<CardVariant, readonly (typeof SECTIONS)[number][]> = {
  full: ['rows', 'stats', 'statsNote', 'footer', 'cta'],
  table: ['columns', 'footer'],
  compact: [],
  span: [],
};
const RELATION_FIELDS = ['fromColumn', 'toColumn', 'cardinality'] as const;

/** Rules that depend on the diagram kind: lanes, phases, compact cards and the node types each kind uses. */
export function kindDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const lanes = isLaneKind(d.kind);
  const variant = cardVariant(d);
  const roomy = cardVariant({ kind: d.kind });
  const types = nodeTypes(d.kind);
  const laneIds = (d.lanes ?? []).map((l) => l.id);
  const staged = stagedNodes(d);
  // An overview's tables keep their columns undrawn: the relations follow from them and the inspector lists them.
  const takes = (as: CardVariant, section: (typeof SECTIONS)[number]) => SHOWN[as].includes(section) || (section === 'columns' && d.kind === 'database');
  const hidden = (n: DiagramNode, as: CardVariant) => SECTIONS.filter((section) => n.card[section] !== undefined && !takes(as, section));
  // The other density has to take every card as it is, or the fix would only trade one error for others.
  const canBeFull = variant === 'compact' && d.density === 'compact' && !isCompactKind(d.kind) && d.nodes.every((n) => n.card.tag === undefined && !hidden(n, roomy).length && showsAll(n.card, roomy));
  const canBeCompact = variant !== 'compact' && variant !== 'span' && d.nodes.every((n) => !hidden(n, 'compact').length && showsAll(n.card, 'compact'));

  d.nodes.forEach((n, i) => {
    if (!types.includes(n.type)) {
      const near = nearestType(d.kind, n.type);
      out.push(
        error('semantics/type-for-kind', `/nodes/${i}/type`, `A ${d.kind} diagram has no "${n.type}" nodes`, { type: n.type, kind: d.kind, allowed: types }, [
          ...(near ? [`use "${near}"`] : []),
          `use one of: ${types.join(', ')}`,
        ]),
      );
    }
    if (lanes && n.lane === undefined && d.lanes?.length) {
      const tied = lanesOfGroup(d, n.group);
      const fits = tied.length ? tied : laneIds.slice(0, 3);
      out.push(error('semantics/missing-lane', `/nodes/${i}`, `Node "${n.id}" has no lane`, { id: n.id, lanes: laneIds }, fits.map((l) => `set "lane": "${l}"`)));
    }
    if (!lanes && n.lane !== undefined)
      out.push(error('semantics/lane-for-kind', `/nodes/${i}/lane`, `Only workflow and lifecycle nodes sit in lanes`, { kind: d.kind }, ['remove "lane"', ...(!hasGroups(d.kind) || staged.has(n.id) ? [] : ['use "group" instead'])]));
    for (const section of hidden(n, variant))
      out.push(
        error('semantics/card-section-for-kind', `/nodes/${i}/card/${section}`, `${variant === 'span' ? 'The spans of a waterfall' : `${d.density && !isCompactKind(d.kind) ? 'Compact' : d.kind} cards`} show no ${section}`, { section, kind: d.kind }, [
          `remove "${section}"`,
          'move the detail into an evidence note',
          ...(canBeFull ? ['remove "density" to use full cards'] : []),
        ]),
      );
    if (variant !== 'compact' && variant !== 'span' && n.card.tag !== undefined) {
      out.push(error('semantics/tag-for-kind', `/nodes/${i}/card/tag`, 'Only compact cards show a tag', { kind: d.kind }, [
        ...(variant === 'full' && takesRow(n.card, n.card.tag) ? ['move it into a card row'] : []),
        'remove "tag"',
        ...(canBeCompact ? ['set "density": "compact"'] : []),
      ]));
    }
  });

  if ((isCompactKind(d.kind) || variant === 'span') && d.density !== undefined)
    out.push(warning('semantics/density-ignored', '/density', variant === 'span' ? 'The spans of a waterfall have one size' : `${d.kind} cards are always compact`, { kind: d.kind }, ['remove "density"']));

  // Swimlanes are routed edge by edge; past this they're slow to lay out and too dense to read anyway.
  if (lanes && d.nodes.length > LIMITS.laneNodes)
    out.push(error('semantics/too-many-for-kind', '/nodes', `A ${d.kind} diagram holds at most ${LIMITS.laneNodes} nodes (this one has ${d.nodes.length})`, { count: d.nodes.length, max: LIMITS.laneNodes }, [
      'split it into one diagram per phase or per lane group',
    ]));

  if (lanes && !d.lanes?.length)
    out.push(error('semantics/missing-lanes', '', `A ${d.kind} diagram needs "lanes"`, { kind: d.kind }, ['add "lanes": [{ "id": …, "label": … }] and set each node\'s "lane"']));
  if (!lanes && d.lanes)
    out.push(error('semantics/lanes-for-kind', '/lanes', 'Only workflow and lifecycle diagrams have lanes', { kind: d.kind }, [
      'remove "lanes"',
      ...(!hasGroups(d.kind) || d.nodes.some((n) => n.lane !== undefined && staged.has(n.id)) ? [] : ['use "groups" instead']),
    ]));
  if (lanes) {
    const used = new Set(d.nodes.map((n) => n.lane));
    // An empty lane can take a node, and the group it is in, only from lanes with something else in them.
    const crowded = new Set(laneIds.filter((l) => new Set(d.nodes.filter((n) => n.lane === l).map((n) => n.group ?? n)).size > 1));
    const lanesOf = (n: DiagramNode) => (n.group === undefined ? laneIds.filter((l) => l === n.lane) : lanesOfGroup(d, n.group));
    const spare = d.nodes.some((n) => lanesOf(n).every((l) => crowded.has(l)));
    d.lanes?.forEach((l, i) => {
      if (!used.has(l.id))
        out.push(warning('semantics/empty-lane', `/lanes/${i}`, `Lane "${l.id}" has no nodes`, { id: l.id }, [
          ...(spare ? [`set "lane": "${l.id}" on its nodes`] : []),
          ...(laneIds.length > 1 ? ['remove the lane'] : []),
        ]));
    });
  }

  if ((lanes || !hasGroups(d.kind) || d.kind === 'database') && d.direction !== undefined)
    out.push(
      warning('semantics/direction-ignored', '/direction', `${d.kind} diagrams always flow left to right${hasGroups(d.kind) ? '' : ' and top to bottom'}`, { kind: d.kind }, ['remove "direction"']),
    );

  if (!hasGroups(d.kind) && d.groups) {
    const members = d.nodes.some((n) => n.group !== undefined) ? ' and the "group" of its nodes' : '';
    out.push(error('semantics/groups-for-kind', '/groups', `A ${d.kind} diagram has no groups`, { kind: d.kind }, [`remove "groups"${members}`, ...(d.kind === 'sequence' ? ['use "phases" to band messages'] : [])]));
  }
  if (lanes) {
    d.groups?.forEach((g, i) => {
      if (g.parent !== undefined)
        out.push(error('semantics/nested-group-for-kind', `/groups/${i}/parent`, `Groups in a ${d.kind} diagram don't nest`, { id: g.id }, ['remove "parent"']));
      const memberLanes = lanesOfGroup(d, g.id);
      if (memberLanes.length > 1)
        out.push(
          error('semantics/group-spans-lanes', `/groups/${i}`, `Group "${g.id}" spans lanes ${memberLanes.join(', ')}; a group sits inside one lane`, { id: g.id, lanes: memberLanes }, [
            'split it into one group per lane',
            'move its nodes into one lane',
          ]),
        );
    });
  }

  d.edges.forEach((e, i) => {
    if (d.kind === 'database') {
      if (e.kind !== undefined && e.kind !== 'sync')
        out.push(error('semantics/edge-kind-for-kind', `/edges/${i}/kind`, `A relation between tables is never "${e.kind}"`, { id: e.id, kind: d.kind }, ['remove "kind"']));
      return;
    }
    for (const field of RELATION_FIELDS)
      if (e[field] !== undefined)
        out.push(error('semantics/relation-for-kind', `/edges/${i}/${field}`, `Only the relations of a database diagram have a "${field}"`, { id: e.id, kind: d.kind }, [`remove "${field}"`]));
  });

  if ((d.kind === 'database' || d.kind === 'waterfall') && d.phases)
    out.push(error('semantics/phases-for-kind', '/phases', `A ${d.kind} diagram has no phases`, { kind: d.kind }, ['remove "phases"']));
  else out.push(...phaseDiagnostics(d));
  if (lanes && d.lanes?.length) out.push(...laneGroupDiagnostics(d));
  if (d.kind === 'sequence') out.push(...sequenceDiagnostics(d));
  out.push(...timeDiagnostics(d));
  if (d.kind === 'waterfall') out.push(...waterfallDiagnostics(d));
  return out;
}

/** Replies that answer nothing, and time bands that overlap (each band spans its first to its last message). */
function sequenceDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  // Calls still waiting for a reply, per (caller → callee) pair.
  const waiting = new Map<string, number>();
  const known = new Set(d.nodes.map((n) => n.id));
  d.edges.forEach((e, i) => {
    if (e.from === e.to) return;
    if (e.kind !== 'return') {
      if (e.kind !== 'async') waiting.set(`${e.from}>${e.to}`, (waiting.get(`${e.from}>${e.to}`) ?? 0) + 1);
      return;
    }
    const key = `${e.to}>${e.from}`;
    const open = waiting.get(key) ?? 0;
    if (open > 0) waiting.set(key, open - 1);
    else
      out.push(
        warning('semantics/unmatched-return', `/edges/${i}`, `Reply "${e.id}" answers no earlier call from "${e.to}" to "${e.from}"`, { id: e.id }, [
          ...(known.has(e.from) && known.has(e.to) && d.edges.length < LIMITS.edges ? [`add the call from "${e.to}" to "${e.from}" before it`] : []),
          'remove "kind": "return" if it is a call of its own',
        ]),
      );
  });

  const spans = timeBands(d);
  // A band spans its first to its last message: messages in between it doesn't list are in it anyway.
  for (const sp of spans) {
    const listed = new Set(d.phases![sp.i]!.edges);
    const unlisted = d.edges.slice(sp.first, sp.last + 1).filter((e) => !listed.has(e.id)).map((e) => e.id);
    // Neither a message of another phase, nor one whose id means an earlier message.
    const addable = unlisted.every((id) => !d.phases!.some((p) => p.edges?.includes(id)) && d.edges.findIndex((e) => e.id === id) > sp.first);
    if (unlisted.length)
      out.push(
        warning('semantics/phase-gap', `/phases/${sp.i}/edges`, `Phase "${sp.id}" also covers ${unlisted.map((x) => `"${x}"`).join(', ')}, between its first and last message`, { id: sp.id, unlisted }, [
          ...(addable ? [`add ${unlisted.map((x) => `"${x}"`).join(', ')} to the phase`] : []),
          'reorder the messages so the band is contiguous',
        ]),
      );
  }
  const inOrder = [...spans].sort((a, b) => a.first - b.first).every((sp, k, all) => k === 0 || all[k - 1]!.last < sp.first);
  let prev = spans[0];
  for (const cur of spans.slice(1)) {
    if (cur.first <= prev!.last) {
      const fixes = [
        ...(cur.last > prev!.last ? [`list only messages after "${d.edges[prev!.last]!.id}" in "${cur.id}"`] : []),
        ...(inOrder ? ['reorder the phases to follow the messages'] : []),
      ];
      out.push(
        error('semantics/phase-overlap', `/phases/${cur.i}`, `Phase "${cur.id}" starts before phase "${prev!.id}" ends; time bands follow each other`, { id: cur.id, previous: prev!.id }, fixes.length ? fixes : ['remove the phase']),
      );
    }
    if (cur.last > prev!.last) prev = cur;
  }
  return out;
}

/** Whether the phases can be put in an order no edge runs against: none leads to another that leads back to it. */
function phasesCanFollowEdges(d: DiagramDraft): boolean {
  // A phase stands for its nodes as a hub linked both ways with each. No node id has a slash.
  const hub = (i: number) => `/${i}`;
  const links = d.phases!.flatMap((p, i) => (p.nodes ?? []).flatMap((n): [string, string][] => [[hub(i), n], [n, hub(i)]]));
  const flow = d.edges.filter((e) => e.kind !== 'return').map((e): [string, string] => [e.from, e.to]);
  return cycles([...d.nodes.map((n) => n.id), ...d.phases!.map((_, i) => hub(i))], [...flow, ...links]).every((set) => set.filter((x) => x.startsWith('/')).length < 2);
}

function phaseDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (!d.phases?.length) return out;
  const lanes = isLaneKind(d.kind);
  const want = phaseLists(d);
  const byNodes = want === 'nodes';
  const other = byNodes ? 'edges' : 'nodes';
  const owner = new Map<string, number>();
  const holding = (m: string) => d.phases!.filter((p) => p[want]?.includes(m));
  /** Whether a phase still lists something once `m` is out of it. */
  const keeps = (p: DiagramPhase, m: string) => p[want]!.some((x) => x !== m);
  d.phases.forEach((p, i) => {
    const members = p[want];
    const fillable = phaseCanTake(d, i).length > 0;
    if (p[other] !== undefined)
      out.push(
        error('semantics/phase-members', `/phases/${i}/${other}`, `${d.kind} phases list ${want}, not ${other}`, { kind: d.kind }, [members?.length || fillable ? `replace "${other}" with the "${want}" this phase spans` : 'remove the phase']),
      );
    if (!members?.length) {
      out.push(error('semantics/phase-members', `/phases/${i}`, `Phase "${p.id}" lists no ${want}`, { id: p.id }, [...(fillable ? [`list the ${want} this phase spans in "${want}"`] : []), 'remove the phase']));
      return;
    }
    members.forEach((m, j) => {
      const first = owner.get(m);
      if (first === undefined || first === i) return void owner.set(m, i);
      const holders = holding(m);
      const other = holders.length === 2 ? holders.find((x) => x !== p && keeps(x, m)) : undefined;
      const from = keeps(p, m) ? (other ? 'one of the two phases' : `phase "${p.id}"`) : other && other.id !== p.id && `phase "${other.id}"`;
      const fix = from ? `remove "${m}" from ${from}` : 'remove the phase';
      out.push(error('semantics/phase-overlap', `/phases/${i}/${want}/${j}`, `"${m}" is already in phase "${d.phases![first]!.id}"`, { id: m, phase: d.phases![first]!.id }, [fix]));
    });
  });

  if (byNodes && !lanes) {
    // Stages are laid out as ELK partitions of the top level: a grouped node can't take part.
    const free = new Set(phaseCanTake(d, 0));
    d.nodes.forEach((n, i) => {
      if (n.group !== undefined && owner.has(n.id))
        out.push(error('semantics/phase-member-in-group', `/nodes/${i}/group`, `Node "${n.id}" is in a phase and a group; phases hold ungrouped nodes`, { id: n.id }, ['remove "group"', ...(holding(n.id).every((p) => keeps(p, n.id)) ? [`remove "${n.id}" from its phase`] : [])]));
      else if (free.has(n.id))
        out.push(warning('semantics/unphased-node', `/nodes/${i}`, `Node "${n.id}" is in no phase; it is placed in its first predecessor's`, { id: n.id }, ['add it to a phase\'s "nodes"']));
    });
    // The layout can't hold a group to a stage, so its frame lands wherever its cards do: across the bands.
    d.groups?.forEach((g, i) => {
      if (d.nodes.some((n) => n.group === g.id && !owner.has(n.id)))
        out.push(
          warning('semantics/group-outside-phases', `/groups/${i}`, `Group "${g.id}" belongs to no phase; its frame can lie across the phase bands`, { id: g.id }, [
            'ungroup its nodes and add them to a phase',
            'remove "phases" and show the stages as groups',
          ]),
        );
    });
  }

  if (byNodes) {
    // A later phase flowing back into an earlier one (directly or through unphased steps) is laid out as a back
    // edge; say so, it's usually a mistake.
    const back = phaseViolations({ ...d, edges: numbered(d.edges) });
    const reorderable = back.size > 0 && phasesCanFollowEdges(d);
    d.edges.forEach((e, i) => {
      const phase = back.get(String(i));
      if (phase === undefined) return;
      const into = d.phases![phase]!.id;
      out.push(
        warning('semantics/phase-order', `/edges/${i}`, `Edge "${e.id}" leads back into phase "${into}" from a later phase`, { id: e.id, phase: into }, [
          'mark it "kind": "return" if it loops back on purpose',
          ...(reorderable ? ['reorder the phases'] : []),
        ]),
      );
    });
  }
  return out;
}

/** A lane group is drawn around its members: it must not end up enclosing another step of the same lane. */
function laneGroupDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  if (!d.groups?.length) return out;
  const col = assignColumns(d, backEdges(d));
  d.groups.forEach((g, i) => {
    const members = d.nodes.filter((n) => n.group === g.id && n.lane !== undefined);
    const lanes = new Set(members.map((n) => n.lane));
    if (members.length < 2 || lanes.size !== 1) return;
    const cs = members.map((n) => col.get(n.id)!);
    const [lo, hi] = [Math.min(...cs), Math.max(...cs)];
    const inside = d.nodes.filter((n) => n.group !== g.id && lanes.has(n.lane) && col.get(n.id)! >= lo && col.get(n.id)! <= hi).map((n) => n.id);
    if (inside.length)
      out.push(
        warning('semantics/group-not-contiguous', `/groups/${i}`, `Group "${g.id}" would also frame ${inside.map((x) => `"${x}"`).join(', ')}, which sit between its steps`, { id: g.id, inside }, [
          `add ${inside.map((x) => `"${x}"`).join(', ')} to the group`,
          'split the group into neighbouring steps',
        ]),
      );
  });
  return out;
}
