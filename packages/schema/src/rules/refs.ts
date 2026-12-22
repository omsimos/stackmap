import { BRAND_SLUGS, type DiagramDraft } from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { closest } from '../util';

function unknownRef(code: string, subject: string, kind: string, id: string, known: ReadonlySet<string>, extraFix: string): Diagnostic {
  const near = closest(id, known);
  return {
    code,
    severity: 'error',
    subject,
    message: `Unknown ${kind} "${id}"`,
    evidence: { id, closest: near },
    allowedFixes: [...near.map((n) => `use "${n}"`), extraFix],
  };
}

/** Dangling references, group parent cycles and unknown brands. */
export function refsDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out: Diagnostic[] = [];
  const nodeIds = new Set(d.nodes.map((n) => n.id));
  const groups = d.groups ?? [];
  const groupIds = new Set(groups.map((g) => g.id));

  groups.forEach((g, i) => {
    if (g.parent !== undefined && !groupIds.has(g.parent))
      out.push(unknownRef('refs/unknown-group', `/groups/${i}/parent`, 'group', g.parent, groupIds, `remove "parent" or add group "${g.parent}"`));
  });

  // A parent chain that comes back to the group it started from is a cycle; one that only leads into a cycle is not.
  // Report each cycle once, at its first group in document order.
  const parentOf = new Map(groups.map((g) => [g.id, g.parent]));
  const reported = new Set<string>();
  groups.forEach((g, i) => {
    const cycle: string[] = [];
    let cur: string | undefined = g.id;
    while (cur !== undefined && !cycle.includes(cur)) {
      cycle.push(cur);
      cur = parentOf.get(cur);
    }
    if (cur !== g.id || reported.has(g.id)) return;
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

  d.nodes.forEach((n, i) => {
    if (n.group !== undefined && !groupIds.has(n.group))
      out.push(unknownRef('refs/unknown-group', `/nodes/${i}/group`, 'group', n.group, groupIds, `remove "group" or add group "${n.group}"`));
    const brand = n.card.brand;
    if (brand !== undefined && !BRAND_SLUGS.includes(brand)) {
      const near = closest(brand, BRAND_SLUGS);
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

  const laneIds = new Set(d.lanes?.map((l) => l.id));
  d.nodes.forEach((n, i) => {
    if (n.lane !== undefined && d.lanes && !laneIds.has(n.lane))
      out.push(unknownRef('refs/unknown-lane', `/nodes/${i}/lane`, 'lane', n.lane, laneIds, `add lane "${n.lane}"`));
  });

  const edgeIds = new Set(d.edges.map((e) => e.id));
  d.phases?.forEach((p, i) => {
    p.nodes?.forEach((id, j) => {
      if (!nodeIds.has(id)) out.push(unknownRef('refs/unknown-phase-node', `/phases/${i}/nodes/${j}`, 'node', id, nodeIds, `remove "${id}" from the phase`));
    });
    p.edges?.forEach((id, j) => {
      if (!edgeIds.has(id)) out.push(unknownRef('refs/unknown-phase-edge', `/phases/${i}/edges/${j}`, 'edge', id, edgeIds, `remove "${id}" from the phase`));
    });
  });

  d.edges.forEach((e, i) => {
    for (const end of ['from', 'to'] as const) {
      if (!nodeIds.has(e[end]))
        out.push(unknownRef('refs/unknown-node', `/edges/${i}/${end}`, 'node', e[end], nodeIds, `add node "${e[end]}" or remove the edge`));
    }
  });

  d.views?.forEach((v, i) => {
    v.nodes.forEach((id, j) => {
      if (!nodeIds.has(id))
        out.push(unknownRef('refs/unknown-view-node', `/views/${i}/nodes/${j}`, 'node', id, nodeIds, `remove "${id}" from the view`));
    });
  });

  return out;
}
