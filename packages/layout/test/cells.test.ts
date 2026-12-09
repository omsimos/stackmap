import { beforeAll, describe, expect, it } from 'vitest';
import type { DiagramDraft, DiagramEdge, DiagramNode, NodeType } from '@stackmap/core';
import { GALLERY } from '@stackmap/core/gallery';
import { commerceApi, groupedPlatform } from '@stackmap/core/samples';
import { lineMarks, placeLabel } from '../src/cell-labels';
import { cardCells, layoutCells, routeCells, type CellLabel, type CellLayout, type CellPoint, type CellRect, type TextMetrics } from '../src/index';

const ascii: TextMetrics = {
  width: (s) => [...s].length,
  truncate: (s, n) => ([...s].length <= n ? s : [...s].slice(0, Math.max(0, n - 1)).join('') + '…'),
};

const node = (type: NodeType, card: DiagramNode['card'], extra: Partial<DiagramNode> = {}): DiagramNode => ({ id: card.title, type, card, ...extra });
const svc = (id: string, extra: Partial<DiagramNode> = {}): DiagramNode => ({ id, type: 'service', card: { title: id }, ...extra });
const edge = (id: string, from: string, to: string, extra: Partial<DiagramEdge> = {}): DiagramEdge => ({ id, from, to, ...extra });
const draft = (d: Partial<DiagramDraft>): DiagramDraft => ({ kind: 'architecture', title: 't', nodes: [], edges: [], ...d });

const intersects = (a: CellRect, b: CellRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const right = (r: CellRect) => r.x + r.w - 1;
const bottom = (r: CellRect) => r.y + r.h - 1;
const onBorder = (p: CellPoint, r: CellRect) =>
  ((p.x === r.x || p.x === right(r)) && p.y >= r.y && p.y <= bottom(r)) || ((p.y === r.y || p.y === bottom(r)) && p.x >= r.x && p.x <= right(r));
const onCorner = (p: CellPoint, r: CellRect) => (p.x === r.x || p.x === right(r)) && (p.y === r.y || p.y === bottom(r));

function expectEndsOnSides({ draft: d, nodes, edges }: CellLayout) {
  for (const e of d.edges) {
    const pts = edges[e.id]!;
    expect(pts.length, e.id).toBeGreaterThanOrEqual(2);
    for (const [p, card] of [[pts[0]!, nodes[e.from]!], [pts.at(-1)!, nodes[e.to]!]] as const) {
      expect(onBorder(p, card), `${e.id} at ${JSON.stringify(p)} on ${JSON.stringify(card)}`).toBe(true);
      expect(onCorner(p, card), `${e.id} at ${JSON.stringify(p)} on a corner of ${JSON.stringify(card)}`).toBe(false);
    }
  }
}

function expectOrthogonal({ edges }: CellLayout) {
  for (const [id, pts] of Object.entries(edges)) {
    for (const [i, p] of pts.slice(1).entries()) expect(p.x === pts[i]!.x || p.y === pts[i]!.y, `${id} ${JSON.stringify(pts)}`).toBe(true);
  }
}

const pill = (l: CellLabel) => ({ x: l.x - 1, y: l.y, w: ascii.width(l.text) + 2, h: 1 });

function expectLabelsApart({ labels }: CellLayout) {
  const placed = Object.entries(labels);
  for (const [i, [a, la]] of placed.entries()) {
    for (const [b, lb] of placed.slice(i + 1)) expect(intersects(pill(la), pill(lb)), `label ${a} (${la.text}) × ${b} (${lb.text})`).toBe(false);
  }
}

function expectDrawable({ edges }: CellLayout) {
  for (const [id, pts] of Object.entries(edges)) expect(new Set(pts.map((p) => `${p.x},${p.y}`)).size, `${id} ${JSON.stringify(pts)}`).toBeGreaterThanOrEqual(2);
}

function expectLabelsOffCards({ nodes, labels }: CellLayout) {
  for (const [id, l] of Object.entries(labels)) {
    for (const [n, c] of Object.entries(nodes)) expect(intersects(pill(l), c), `label ${id} over ${n}`).toBe(false);
  }
}

/**
 * A padded label may cover empty cells and straight horizontal line, never a bend, join, crossing, vertical line, route
 * end or arrowhead cell, of any edge.
 */
function expectLabelsOffJoins({ edges, labels }: Pick<CellLayout, 'edges' | 'labels'>) {
  const lines = new Map<string, { other: number; end: boolean }>();
  const at = (p: CellPoint) => lines.get(`${p.x},${p.y}`) ?? lines.set(`${p.x},${p.y}`, { other: 0, end: false }).get(`${p.x},${p.y}`)!;
  for (const pts of Object.values(edges)) {
    const cells = routeCells(pts);
    cells.forEach((p, i) => {
      const [prev, next] = [cells[i - 1], cells[i + 1]];
      const flat = prev && next && prev.y === p.y && next.y === p.y;
      if (!flat) at(p).other++;
    });
    for (const p of [cells[0]!, cells.at(-2)!, cells.at(-1)!]) at(p).end = true;
  }
  for (const [id, l] of Object.entries(labels)) {
    const { x, y, w } = pill(l);
    for (let cx = x; cx < x + w; cx++) {
      const line = lines.get(`${cx},${y}`);
      expect(!line || (!line.end && line.other === 0), `label ${id} (${l.text}) over a bend, join or end at ${cx},${y}`).toBe(true);
    }
  }
}

function expectCutsReadable({ draft: d, labels }: CellLayout) {
  for (const e of d.edges) {
    const text = labels[e.id]?.text;
    if (text === undefined || text === e.label) continue;
    expect(ascii.width(text) >= 4 && text.endsWith('…'), `${e.id} cut to "${text}"`).toBe(true);
  }
}

/** Labels whose route has no slot clear of other edges' joins with room for even a cut label, so they are left out. */
const DROPPED: Record<string, string[]> = { groupedPlatform: ['e5'], 'event-stream': ['e10'] };

const graphSamples: [string, DiagramDraft][] = [
  ['commerceApi', commerceApi],
  ['groupedPlatform', groupedPlatform],
  ...Object.entries(GALLERY).filter(([, d]) => d.kind === 'architecture' || d.kind === 'dataflow'),
];

describe.each(graphSamples)('%s', (name, d) => {
  let laid: CellLayout;
  beforeAll(async () => {
    laid = await layoutCells(d, ascii);
  });

  it('places every card without overlap', () => {
    const { nodes } = laid;
    const ids = d.nodes.map((n) => n.id);
    expect(Object.keys(nodes).sort()).toEqual([...ids].sort());
    for (const [i, a] of ids.entries()) for (const b of ids.slice(i + 1)) expect(intersects(nodes[a]!, nodes[b]!), `${a} × ${b}`).toBe(false);
  });

  it('starts and ends every edge on a card border, never a corner', () => expectEndsOnSides(laid));

  it('routes every edge orthogonally', () => expectOrthogonal(laid));

  it('keeps every card inside its group frame', () => {
    const { nodes, groups } = laid;
    for (const n of d.nodes) {
      if (!n.group) continue;
      const [c, g] = [nodes[n.id]!, groups[n.group]!];
      expect(c.x > g.x && right(c) < right(g) && c.y > g.y && bottom(c) < bottom(g), `${n.id} in ${n.group}`).toBe(true);
    }
  });

  it('keeps every label off every card', () => expectLabelsOffCards(laid));

  it('keeps every label clear of every other, padding included', () => expectLabelsApart(laid));

  it('keeps every label off every bend, join and end', () => expectLabelsOffJoins(laid));

  it('cuts a label only to three characters and an ellipsis or more', () => expectCutsReadable(laid));

  it('places every label, whole where it fits', () => {
    for (const e of d.edges.filter((x) => x.label)) {
      if (DROPPED[name]?.includes(e.id)) expect(laid.labels[e.id], e.id).toBeUndefined();
      else expect(laid.labels[e.id]?.text, e.id).toBe(e.label);
    }
  });

  it('gives the same layout twice', async () => expect(await layoutCells(d, ascii)).toEqual(laid));
});

it('sizes a card from its text', () => {
  expect(cardCells(node('database', { title: 'Orders', subtitle: 'PostgreSQL cluster' }), ascii)).toEqual({ w: 22, h: 4 });
  expect(cardCells(node('service', { title: 'API' }), ascii)).toEqual({ w: 14, h: 3 });
  expect(cardCells(node('service', { title: 'x'.repeat(40) }), ascii).w).toBe(30);
});

it('widens the layer gap for the widest label (RIGHT)', async () => {
  const { nodes } = await layoutCells(draft({ direction: 'RIGHT', nodes: [svc('a'), svc('b')], edges: [edge('e', 'a', 'b', { label: 'x'.repeat(20) })] }), ascii);
  expect(nodes.b!.x - (nodes.a!.x + nodes.a!.w)).toBeGreaterThanOrEqual(26);
});

it('draws a return edge from its own source', async () => {
  const { nodes, edges } = await layoutCells(draft({ nodes: [svc('a'), svc('b')], edges: [edge('call', 'a', 'b'), edge('ret', 'b', 'a', { kind: 'return' })] }), ascii);
  expect(onBorder(edges.ret![0]!, nodes.b!)).toBe(true);
  expect(onBorder(edges.ret!.at(-1)!, nodes.a!)).toBe(true);
});

it('orders phases left to right and titles them above', async () => {
  const { nodes, stages } = await layoutCells(
    draft({
      nodes: [svc('b'), svc('a')],
      edges: [edge('e', 'a', 'b')],
      phases: [
        { id: 'p1', label: 'Ingest', nodes: ['a'] },
        { id: 'p2', label: 'Serve', nodes: ['b'] },
      ],
    }),
    ascii,
  );
  expect(nodes.b!.x).toBeGreaterThan(nodes.a!.x + nodes.a!.w);
  expect(stages.p1!.y).toBeLessThan(nodes.a!.y);
  expect(stages.p1!.text).toBe('Ingest');
});

it('titles phases beside their first row (DOWN)', async () => {
  const { nodes, stages } = await layoutCells(
    draft({
      direction: 'DOWN',
      nodes: [svc('a'), svc('b')],
      edges: [edge('e', 'a', 'b')],
      phases: [
        { id: 'p1', label: 'Ingest', nodes: ['a'] },
        { id: 'p2', label: 'Serve', nodes: ['b'] },
        { id: 'p3', label: 'Empty', nodes: [] },
      ],
    }),
    ascii,
  );
  expect(nodes.b!.y).toBeGreaterThan(nodes.a!.y + nodes.a!.h);
  expect(stages.p1).toEqual({ x: 2, y: nodes.a!.y, text: 'Ingest' });
  expect(stages.p2).toEqual({ x: 2, y: nodes.b!.y, text: 'Serve' });
  expect(stages.p3).toBeUndefined();
  expect(nodes.a!.x).toBeGreaterThanOrEqual(2 + 'Ingest'.length + 2);
});

it('lays out one node with no edges', async () => {
  const out = await layoutCells(draft({ nodes: [svc('solo')] }), ascii);
  expect(out.nodes.solo).toMatchObject({ w: 14, h: 3 });
  expect(out.edges).toEqual({});
  expect(out.stages).toEqual({});
  expect(out.width).toBeGreaterThanOrEqual(out.nodes.solo!.x + out.nodes.solo!.w);
  expect(out.height).toBeGreaterThanOrEqual(out.nodes.solo!.y + out.nodes.solo!.h);
});

it('lays out a self-edge and an edge into a group from outside', async () => {
  const { edges } = await layoutCells(
    draft({
      groups: [{ id: 'g', label: 'Group' }],
      nodes: [svc('a'), svc('b', { group: 'g' })],
      edges: [edge('loop', 'a', 'a', { label: 'retry' }), edge('in', 'a', 'b')],
    }),
    ascii,
  );
  expect(edges.loop!.length).toBeGreaterThanOrEqual(2);
  expect(edges.in!.length).toBeGreaterThanOrEqual(2);
});

it('loops a self-edge over the top of a short card, top-down too', async () => {
  for (const direction of ['RIGHT', 'DOWN'] as const) {
    const out = await layoutCells(draft({ direction, nodes: [svc('a'), svc('b')], edges: [edge('loop', 'a', 'a', { label: 'retry later' }), edge('next', 'a', 'b')] }), ascii);
    const [first, last] = [out.edges.loop![0]!, out.edges.loop!.at(-1)!];
    expect(first, direction).not.toEqual(last);
    expect([first.y, last.y], direction).toEqual([out.nodes.a!.y, out.nodes.a!.y]);
    expect(out.labels.loop?.text, direction).toBe('retry later');
    expectEndsOnSides(out);
    expectLabelsOffCards(out);
  }
});

it('jogs a straight run between cards whose sides share no middle row', async () => {
  const out = await layoutCells(
    draft({
      nodes: [svc('n0', { card: { title: 'x', subtitle: 's' } }), svc('n1'), svc('n2'), svc('n3', { card: { title: 'x', subtitle: 's' } })],
      edges: [edge('e0', 'n2', 'n0'), edge('e1', 'n3', 'n1'), edge('e2', 'n1', 'n2'), edge('e5', 'n2', 'n1')],
      phases: [
        { id: 'p1', label: 'One', nodes: ['n0'] },
        { id: 'p2', label: 'Two', nodes: ['n1'] },
      ],
    }),
    ascii,
  );
  expectEndsOnSides(out);
  expectOrthogonal(out);
});

describe('cutting a label to fit', () => {
  /** CJK and fullwidth characters take two columns, as in a terminal. */
  const wide: TextMetrics = {
    width: (s) => [...s].reduce((n, c) => n + (c.codePointAt(0)! >= 0x2e80 ? 2 : 1), 0),
    truncate: (s, n) => {
      if (wide.width(s) <= n) return s;
      let kept = '';
      for (const c of s) {
        if (wide.width(kept + c) > n - 1) break;
        kept += c;
      }
      return `${kept}…`;
    },
  };
  // A flat run from x 0 to `end` gives text columns 3 to end - 4. A route crossing at `at` takes at - 1 to at + 1.
  const place = (end: number, at: number, label: string, metrics = ascii) => {
    const run = [{ x: 0, y: 5 }, { x: end, y: 5 }];
    const crossing = [{ x: at, y: 0 }, { x: at, y: 10 }];
    return { run, crossing, label: placeLabel(run, label, metrics, lineMarks([run, crossing])) };
  };

  it('keeps three characters and an ellipsis in four free columns, off the crossing', () => {
    const { run, crossing, label } = place(16, 8, 'enqueue');
    expect(label).toEqual({ x: 3, y: 5, text: 'enq…' });
    expectLabelsOffJoins({ edges: { run, crossing }, labels: { run: label! } });
  });

  it('drops a label with only three free columns', () => {
    expect(place(15, 7, 'enqueue').label).toBeNull();
  });

  it('counts the columns of wide characters it keeps', () => {
    expect(place(16, 8, '注文サービス', wide).label).toBeNull();
    expect(place(17, 9, '注文サービス', wide).label?.text).toBe('注文…');
  });
});

it('keeps labels that share a run apart', async () => {
  const out = await layoutCells(
    draft({ direction: 'DOWN', nodes: [svc('a'), svc('b'), svc('c')], edges: [edge('ab', 'a', 'b', { label: 'valid' }), edge('ac', 'a', 'c', { label: 'enriched' })] }),
    ascii,
  );
  expectLabelsApart(out);
  expectLabelsOffJoins(out);
  expect(out.labels.ab?.text).toBe('valid');
  expect(out.labels.ac?.text).toBe('enriched');
});

it('draws six self-loops on one card, each a real route', async () => {
  for (const direction of ['RIGHT', 'DOWN'] as const) {
    const loops = Array.from({ length: 6 }, (_, i) => edge(`loop${i}`, 'a', 'a', i % 2 ? { kind: 'return' } : {}));
    const out = await layoutCells(draft({ direction, nodes: [svc('a'), svc('b')], edges: [...loops, edge('next', 'a', 'b')] }), ascii);
    expectDrawable(out);
    expectOrthogonal(out);
  }
});

it('keeps a run straight where ELK gives its ends a hair apart (31.5 and 31.499999999999996)', async () => {
  const card = (id: string, len: number, extra: Partial<DiagramNode> = {}, subtitle = false) => svc(id, { card: { title: 'x'.repeat(len), ...(subtitle ? { subtitle: 's' } : {}) }, ...extra });
  const out = await layoutCells(
    draft({
      groups: [{ id: 'g1', label: 'G one' }, { id: 'g2', label: 'G2', parent: 'g1' }],
      nodes: [card('n0', 6, { group: 'g2' }), card('n1', 4, { group: 'g1' }, true), card('n2', 19, {}, true), card('n3', 19, { group: 'g1' }), card('n4', 18), card('n5', 15, {}, true), card('n6', 17), card('n7', 20, {}, true)],
      edges: [edge('e0', 'n7', 'n0', { label: 'llll', kind: 'return' }), edge('e1', 'n5', 'n7', { label: 'l'.repeat(14) }), edge('e2', 'n1', 'n3'), edge('e3', 'n0', 'n6', { label: 'l'.repeat(13) })],
      phases: [
        { id: 'p1', label: 'One', nodes: ['n0'] },
        { id: 'p2', label: 'Two', nodes: ['n1'] },
      ],
    }),
    ascii,
  );
  expectOrthogonal(out);
  expectEndsOnSides(out);
});

it('refuses lane kinds', async () => {
  const wf = draft({ nodes: [svc('a')] });
  await expect(layoutCells({ ...wf, kind: 'workflow' }, ascii)).rejects.toThrow('workflow diagrams are not supported');
  await expect(layoutCells({ ...wf, kind: 'lifecycle' }, ascii)).rejects.toThrow('lifecycle diagrams are not supported');
});

it('lays out 400 nodes and 1000 labelled edges', async () => {
  // Enough line marks to overflow the stack spread into one call, and minutes of ELK with the small-diagram settings.
  let seed = 7;
  const rand = (n: number) => Math.floor((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648 * n);
  const types: NodeType[] = ['service', 'database', 'queue', 'client', 'external'];
  const nodes = Array.from({ length: 400 }, (_, i) => node(types[i % types.length]!, { title: `Node number ${i}`, subtitle: i % 2 ? `sub ${i}` : undefined }, { id: `n${i}` }));
  const edges = Array.from({ length: 1000 }, (_, i) => {
    const a = rand(400);
    const b = rand(400);
    return edge(`e${i}`, `n${a}`, `n${b === a ? (a + 1) % 400 : b}`, { label: `call ${i} label` });
  });
  const out = await layoutCells(draft({ nodes, edges }), ascii);
  for (const e of edges) expect(out.edges[e.id]!.length, e.id).toBeGreaterThanOrEqual(2);
  expectLabelsApart(out);
}, 60_000);

describe('compact cells', () => {
  it('sizes a compact card to its title alone, three rows tall', () => {
    const card = node('service', { title: 'orders', subtitle: 'A subtitle much longer than the title' });
    expect(cardCells(card, ascii, 'compact')).toEqual({ w: 10, h: 3 });
    expect(cardCells(node('service', { title: 'a' }), ascii, 'compact').w).toBe(8);
    expect(cardCells(card, ascii).h).toBe(4);
  });

  it('packs a diagram into less room than full cards, and still routes every edge', async () => {
    const full = await layoutCells(groupedPlatform, ascii);
    const compact = await layoutCells(groupedPlatform, ascii, 'compact');
    expect(compact.width * compact.height).toBeLessThan(full.width * full.height);
    expectEndsOnSides(compact);
    expectOrthogonal(compact);
  });
});
