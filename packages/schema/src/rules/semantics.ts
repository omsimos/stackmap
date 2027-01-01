import { backEdges, cardVariant, LARGE_DIAGRAM, type DiagramDraft } from '@stackmap/core';
import type { Diagnostic } from '../diagnostics';
import { LIMITS } from '../schema';
import { unusedId } from '../util';
import { showsAll, takesRow } from './card-fit';
import { goesWith, numbered, stagedNodes } from './fix-limits';

function duplicates(items: { id: string }[] | undefined, collection: string): Diagnostic[] {
  const first = new Map<string, number>();
  const taken = new Set(items?.map((x) => x.id));
  const out: Diagnostic[] = [];
  items?.forEach(({ id }, i) => {
    const at = first.get(id);
    if (at === undefined) return void first.set(id, i);
    const unused = unusedId(id, taken);
    taken.add(unused);
    out.push({
      code: 'semantics/duplicate-id',
      severity: 'error',
      subject: `/${collection}/${i}/id`,
      message: `Duplicate ${collection.slice(0, -1)} id "${id}"`,
      evidence: { id, first: `/${collection}/${at}/id` },
      allowedFixes: [`rename to a unique id, e.g. "${unused}"`, 'remove the duplicate'],
    });
  });
  return out;
}

/** Sets of nodes that all reach each other, each in `nodes` order, a set before those that lead into it (Kosaraju). */
export function cycles(nodes: string[], edges: [string, string][]): string[][] {
  const linked = (pairs: [string, string][]) => {
    const to = new Map(nodes.map((n) => [n, [] as string[]]));
    for (const [a, b] of pairs) if (to.has(b)) to.get(a)?.push(b);
    return to;
  };
  /** What `n` reaches outside `seen`, itself last. */
  const walk = (n: string, next: Map<string, string[]>, seen: Set<string>): string[] => {
    if (seen.has(n)) return [];
    seen.add(n);
    return [...next.get(n)!.flatMap((m) => walk(m, next, seen)), n];
  };
  const [visited, placed] = [new Set<string>(), new Set<string>()];
  const [next, prev] = [linked(edges), linked(edges.map(([a, b]) => [b, a]))];
  const finished = nodes.flatMap((n) => walk(n, next, visited));
  const sets = finished.reverse().map((n) => walk(n, prev, placed));
  return sets.reverse().filter((set) => set.length > 1).map((set) => set.sort((a, b) => nodes.indexOf(a) - nodes.indexOf(b)));
}

/** Size, duplicate ids and row labels, orphans, self-loops, parallel edges, dataflow cycles, empty views and groups. */
export function semanticsDiagnostics(d: DiagramDraft): Diagnostic[] {
  const out = (['nodes', 'edges', 'groups', 'views', 'lanes', 'phases'] as const).flatMap((collection) => duplicates(d[collection], collection));

  const variant = cardVariant(d);
  // Two rows under one label read as a typo, or as one fact split in two; the reader can't tell which.
  d.nodes.forEach((n, i) => {
    const first = new Map<string, number>();
    n.card.rows?.forEach((r, j) => {
      const key = r.label.trim().toLowerCase();
      const at = first.get(key);
      if (at === undefined) return void first.set(key, j);
      const kept = n.card.rows![at]!;
      const merged = { ...kept, value: [...new Set([kept.value, r.value])].join(', ') };
      out.push({
        code: 'semantics/duplicate-row-label',
        severity: 'warning',
        subject: `/nodes/${i}/card/rows/${j}/label`,
        message: `Two rows on "${n.id}" are both labelled "${r.label.trim()}"`,
        evidence: { id: n.id, label: r.label, first: `/nodes/${i}/card/rows/${at}/label` },
        allowedFixes: [...(variant !== 'full' || showsAll({ title: '', rows: [merged] }, 'full') ? ['merge the two rows into one (both values in one value)'] : []), 'give the second row its own label'],
      });
    });
  });

  d.nodes.forEach((n, i) => {
    const first = new Map<string, number>();
    n.card.columns?.forEach(({ name }, j) => {
      const at = first.get(name);
      if (at === undefined) return void first.set(name, j);
      out.push({
        code: 'semantics/duplicate-column',
        severity: 'error',
        subject: `/nodes/${i}/card/columns/${j}/name`,
        message: `"${n.id}" lists the column "${name}" twice`,
        evidence: { id: n.id, column: name, first: `/nodes/${i}/card/columns/${at}/name` },
        allowedFixes: ['remove the second column', 'give the second column its own name'],
      });
    });
  });

  d.nodes.forEach((n, i) => {
    if (n.card.statsNote !== undefined && !n.card.stats?.length)
      out.push({
        code: 'semantics/hidden-stats-note',
        severity: 'warning',
        subject: `/nodes/${i}/card/statsNote`,
        message: `The stats note on "${n.id}" is never shown: the card has no stats`,
        evidence: { id: n.id },
        allowedFixes: variant !== 'full'
          ? ['remove "statsNote"', 'move the detail into an evidence note']
          : [...(showsAll({ title: '', stats: [{ value: '1', label: 'x' }], statsNote: n.card.statsNote }, 'full') ? ['add "stats"'] : []), 'remove "statsNote"', ...(takesRow(n.card, n.card.statsNote) ? ['move the note into a card row'] : [])],
      });
    // The card reserves the footer band whether or not anything is in it.
    if (n.card.footer && !n.card.footer.left && !n.card.footer.right && (variant === 'full' || variant === 'table'))
      out.push({
        code: 'semantics/empty-footer',
        severity: 'warning',
        subject: `/nodes/${i}/card/footer`,
        message: `The footer on "${n.id}" is empty: it draws a blank band`,
        evidence: { id: n.id },
        allowedFixes: ['add "left" or "right"', 'remove "footer"'],
      });
  });

  // The authoring contract aims for ~10–40 nodes; well past that cards are unreadable at fit, and a grouped
  // layout of a few hundred nodes takes ELK tens of seconds.
  if (d.nodes.length > LARGE_DIAGRAM)
    out.push({
      code: 'semantics/large-diagram',
      severity: 'warning',
      subject: '/nodes',
      message: `The diagram has ${d.nodes.length} nodes; past ~${LARGE_DIAGRAM} its cards are too small to read on one screen`,
      evidence: { nodes: d.nodes.length, limit: LARGE_DIAGRAM },
      allowedFixes: ['split it into an overview (subsystems as single nodes) plus one diagram per subsystem', 'merge nodes the reader need not tell apart'],
    });

  const linked = new Set(d.edges.flatMap((e) => [e.from, e.to]));
  // A span nothing starts is the outermost one, or a job beside the others.
  if (d.kind !== 'waterfall' && new Set(d.nodes.map((n) => n.id)).size > 1) {
    d.nodes.forEach((n, i) => {
      if (!linked.has(n.id))
        out.push({
          code: 'semantics/orphan-node',
          severity: 'warning',
          subject: `/nodes/${i}`,
          message: `Node "${n.id}" has no connections`,
          evidence: { id: n.id },
          allowedFixes: [...(d.edges.length < LIMITS.edges ? [`add an edge to or from "${n.id}"`] : []), `remove the node${goesWith(d, 'nodes', n.id)}`],
        });
    });
  }

  // A sequence message to oneself is a self-call, drawn as a loop on the lifeline; a table can reference itself;
  // for a span it is an error of its own.
  d.edges.forEach((e, i) => {
    if (e.from !== e.to || d.kind === 'sequence' || d.kind === 'database' || d.kind === 'waterfall') return;
    const looped = d.nodes.find((n) => n.id === e.from);
    const row = variant === 'full' && looped && takesRow(looped.card, '');
    const also = goesWith(d, 'edges', e.id);
    out.push({
      code: 'semantics/self-loop',
      severity: 'warning',
      subject: `/edges/${i}`,
      message: `Edge "${e.id}" connects "${e.from}" to itself`,
      evidence: { id: e.id, node: e.from },
      // Compact cards have no rows, full ones six: past that the fix would trade this warning for an error.
      allowedFixes: [`remove the edge${also}`, `describe the loop in ${row ? 'a card row' : 'an evidence note'} instead${also}`],
    });
  });

  // Two edges a → b of one style share their ports and draw as one line; of different styles they run side by side:
  // either way, one relationship drawn twice. Two tables can be joined by several pairs of columns.
  if (d.kind === 'architecture' || d.kind === 'dataflow' || d.kind === 'database') {
    const first = new Map<string, string>();
    d.edges.forEach((e, i) => {
      if (e.from === e.to && d.kind !== 'database') return;
      const key = [e.from, e.to, e.fromColumn, e.toColumn].join('\u0000');
      const seen = first.get(key);
      if (seen === undefined) return void first.set(key, e.id);
      out.push({
        code: 'semantics/parallel-edge',
        severity: 'warning',
        subject: `/edges/${i}`,
        message: `Edges "${seen}" and "${e.id}" both run from "${e.from}" to "${e.to}"; the reader sees one relationship drawn twice`,
        evidence: { id: e.id, first: seen, from: e.from, to: e.to },
        allowedFixes: [`merge "${e.id}" into "${seen}" (one label for both)`, 'remove the edge'].map((fix) => fix + goesWith(d, 'edges', e.id)),
      });
    });
  }

  if (d.kind === 'dataflow') {
    // An async or return edge is an explicit feedback path (retry, event back-channel), so it doesn't close a cycle.
    const feedback = (e: { kind?: string }) => e.kind === 'async' || e.kind === 'return';
    const flow = d.edges.filter((e) => !feedback(e));
    for (const comp of cycles(d.nodes.map((n) => n.id), flow.map((e) => [e.from, e.to]))) {
      const members = new Set(comp);
      const inside = flow.filter((e) => members.has(e.from) && members.has(e.to) && e.from !== e.to);
      const { phases: _, ...unphased } = d;
      const closing = backEdges({ ...unphased, nodes: d.nodes.filter((n) => members.has(n.id)), edges: numbered(inside) }).size;
      out.push({
        code: 'semantics/dataflow-cycle',
        severity: 'warning',
        subject: `/edges/${d.edges.indexOf(inside[0]!)}`,
        message: `Data flows in a cycle through: ${comp.join(', ')}`,
        evidence: { nodes: comp },
        allowedFixes:
          closing > 1
            ? ['remove or reverse the edges that feed back', 'mark the feedback edges "kind": "async"']
            : ['remove or reverse the edge that feeds back', 'mark the feedback edge "kind": "async"'],
      });
    }
  }

  d.views?.forEach((v, i) => {
    if (v.nodes.length === 0)
      out.push({
        code: 'semantics/empty-view',
        severity: 'error',
        subject: `/views/${i}/nodes`,
        message: `View "${v.id}" focuses no nodes`,
        evidence: { id: v.id },
        allowedFixes: ['list the node ids this view focuses', 'remove the view'],
      });
  });

  const used = [...d.nodes.map((n) => n.group), ...(d.groups ?? []).map((g) => g.parent)];
  const staged = stagedNodes(d);
  // A node that can move into an empty group without leaving its own empty.
  const spare = d.nodes.some((n) => !staged.has(n.id) && (n.group === undefined || used.indexOf(n.group) !== used.lastIndexOf(n.group)));
  d.groups?.forEach((g, i) => {
    if (!used.includes(g.id))
      out.push({
        code: 'semantics/empty-group',
        severity: 'warning',
        subject: `/groups/${i}`,
        message: `Group "${g.id}" contains no nodes or groups`,
        evidence: { id: g.id },
        allowedFixes: [...(spare ? [`set "group": "${g.id}" on its nodes`] : []), 'remove the group'],
      });
  });

  return out;
}
