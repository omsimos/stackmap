import { BRAND_SLUGS, hasGroups, isLaneKind, type DiagramDraft } from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { LIMITS } from '../schema';
import { closest } from '../util';
import { closestBrands } from './brands';
import { showsAll } from './card-fit';
import { goesWith, lanesOfGroup, phaseCanTake, phaseLists } from './fix-limits';
import { spanEndFits } from './waterfall';

/** `fits` says whether a known id can stand here without breaking another rule. */
function unknownRef(code: string, subject: string, kind: string, id: string, known: ReadonlySet<string>, otherFixes: string[], fits: (known: string) => boolean = () => true): Diagnostic {
  const near = closest(id, known, known.size);
  return {
    code,
    severity: 'error',
    subject,
    message: `Unknown ${kind} "${id}"`,
    evidence: { id, closest: near.slice(0, 3) },
    allowedFixes: [...near.filter(fits).slice(0, 3).map((n) => `use "${n}"`), ...otherFixes],
  };
}

/** Dangling references, group parent cycles and unknown brands. */
export function refsDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const nodeIds = new Set(d.nodes.map((n) => n.id));
  const groups = d.groups ?? [];
  const groupIds = new Set(groups.map((g) => g.id));

  // Of two groups with one id the first counts, as it is the one that keeps the id.
  const parentOf = new Map(groups.map((g) => [g.id, g.parent] as const).reverse());
  /** A group and those around it, up to the outermost one or the first that comes round again. */
  const chain = (id: string) => {
    const ids: string[] = [];
    let cur: string | undefined = id;
    while (cur !== undefined && !ids.includes(cur)) {
      ids.push(cur);
      cur = parentOf.get(cur);
    }
    return { ids, again: cur };
  };
  const removeOrAdd = (key: 'group' | 'parent', id: string) => {
    const addable = hasGroups(d.kind) && groups.length < LIMITS.groups && lanesOfGroup(d, id).length < 2;
    return `remove "${key}"${addable ? ` or add group "${id}"` : ''}`;
  };

  groups.forEach((g, i) => {
    if (g.parent !== undefined && !groupIds.has(g.parent))
      out.push(unknownRef('refs/unknown-group', `/groups/${i}/parent`, 'group', g.parent, groupIds, [removeOrAdd('parent', g.parent)], (id) => !chain(id).ids.includes(g.id)));
  });

  // A parent chain that comes back to the group it started from is a cycle; one that only leads into a cycle is not.
  // Report each cycle once, at its first group in document order.
  const reported = new Set<string>();
  groups.forEach((g, i) => {
    const { ids: cycle, again } = chain(g.id);
    if (again !== g.id || reported.has(g.id)) return;
    for (const id of cycle) reported.add(id);
    out.push({
      code: 'refs/group-cycle',
      severity: 'error',
      subject: `/groups/${i}/parent`,
      message: `Group parents form a cycle: ${[...cycle, cycle[0]].join(' → ')}`,
      evidence: { cycle },
      allowedFixes: [`remove "parent" from one of: ${cycle.join(', ')}`],
    });
  });

  const laneIds = new Set(d.lanes?.map((l) => l.id));
  d.nodes.forEach((n, i) => {
    if (n.group !== undefined && !groupIds.has(n.group)) {
      const joinable = (id: string) => hasGroups(d.kind) && (!laneIds.has(n.lane!) || lanesOfGroup(d, id).every((l) => l === n.lane));
      out.push(unknownRef('refs/unknown-group', `/nodes/${i}/group`, 'group', n.group, groupIds, [removeOrAdd('group', n.group)], joinable));
    }
    const brand = n.card.brand;
    if (brand !== undefined && !BRAND_SLUGS.includes(brand)) {
      const near = closestBrands(brand);
      out.push({
        code: 'refs/unknown-brand',
        severity: 'warning',
        subject: `/nodes/${i}/card/brand`,
        message: `No icon for brand "${brand}"; the ${n.type} icon is shown instead`,
        evidence: { brand, closest: near },
        allowedFixes: [...near.map((b) => `use "${b}"`), 'remove "brand"'],
      });
    }
  });

  d.nodes.forEach((n, i) => {
    if (n.lane === undefined || !d.lanes?.length || laneIds.has(n.lane)) return;
    const tied = lanesOfGroup(d, n.group);
    // Once there is such a lane every node naming it is in it, and its group with it.
    const splits = d.nodes.some((m) => m.lane === n.lane && lanesOfGroup(d, m.group).length);
    const other = splits || d.lanes.length >= LIMITS.lanes ? `use one of: ${[...laneIds].join(', ')}` : `add lane "${n.lane}"`;
    out.push(unknownRef('refs/unknown-lane', `/nodes/${i}/lane`, 'lane', n.lane, laneIds, tied.length ? tied.map((l) => `use "${l}"`) : [other], () => !tied.length));
  });

  const edgeIds = new Set(d.edges.map((e) => e.id));
  d.phases?.forEach((p, i) => {
    for (const [key, kind, known] of [['nodes', 'node', nodeIds], ['edges', 'edge', edgeIds]] as const) {
      const listed = key === phaseLists(d);
      const free = phaseCanTake(d, i);
      const emptied = listed && p[key]?.every((x) => x === p[key]![0]);
      p[key]?.forEach((id, j) => {
        if (known.has(id)) return;
        const drop = emptied ? 'remove the phase' : `remove "${id}" from the phase`;
        out.push(unknownRef(`refs/unknown-phase-${kind}`, `/phases/${i}/${key}/${j}`, kind, id, known, [drop], (x) => !listed || free.includes(x)));
      });
    }
  });

  const full = d.nodes.length >= (isLaneKind(d.kind) ? LIMITS.laneNodes : LIMITS.nodes);
  /** Whether a relation can name this column of a table: one that lists no columns (an overview) takes any. */
  const hasColumn = (table: string, name: string | undefined) => {
    const columns = d.nodes.find((n) => n.id === table)?.card.columns;
    return d.kind !== 'database' || name === undefined || !columns?.length || columns.some((c) => c.name === name);
  };
  const startable = spanEndFits(d);
  d.edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) {
      if (!nodeIds.has(e[end]))
        out.push(unknownRef('refs/unknown-node', `/edges/${i}/${end}`, 'node', e[end], nodeIds, [`${full ? '' : `add node "${e[end]}" or `}remove the edge${goesWith(d, 'edges', e.id)}`], (id) => hasColumn(id, e[`${end}Column`]) && startable(e, end, id)));
    }
  });

  d.edges.forEach((e, i) => {
    for (const [end, field] of [['from', 'fromColumn'], ['to', 'toColumn']] as const) {
      const name = e[field];
      if (name === undefined || hasColumn(e[end], name)) continue;
      const columns = d.nodes.find((n) => n.id === e[end])!.card.columns!;
      const addable = columns.length < LIMITS.columns && showsAll({ title: '', columns: [{ name }] }, 'table');
      out.push(unknownRef('refs/unknown-column', `/edges/${i}/${field}`, 'column', name, new Set(columns.map((c) => c.name)), [...(addable ? [`add column "${name}" to "${e[end]}"`] : []), `remove "${field}"`]));
    }
  });

  d.views?.forEach((v, i) => {
    v.nodes.forEach((id, j) => {
      if (!nodeIds.has(id))
        out.push(unknownRef('refs/unknown-view-node', `/views/${i}/nodes/${j}`, 'node', id, nodeIds, [v.nodes.every((x) => x === id) ? 'remove the view' : `remove "${id}" from the view`]));
    });
  });

  return out;
}
