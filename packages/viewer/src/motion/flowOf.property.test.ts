import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DiagramDraft } from '@stackmap/core';
import { laidOut, maybe } from '../canvas/diagram.arbitrary';
import { toScene } from '../canvas/scene';
import { emphasis } from '../explore/emphasis';
import { buildGraph } from '../explore/graph';
import { INITIAL, type ExploreState } from '../explore/state';
import { flowOf, hasFlow } from './flowOf';

const seed = fc.record({
  selected: maybe(fc.nat()),
  view: maybe(fc.nat()),
  mode: fc.constantFrom('neighbours' as const, 'trace' as const, 'pickEnd' as const, 'route' as const),
  from: fc.nat(),
  to: fc.nat(),
  hidden: fc.array(fc.nat(), { maxLength: 2 }),
  query: maybe(fc.constantFrom('', 'n1', 'zzz')),
  peek: maybe(fc.nat()),
});

type Seed = typeof seed extends fc.Arbitrary<infer T> ? T : never;

function explorer(d: DiagramDraft, s: Seed): ExploreState {
  const node = (i: number) => d.nodes[i % d.nodes.length]!;
  const mode: ExploreState['mode'] =
    s.mode === 'neighbours' || s.mode === 'trace'
      ? { kind: s.mode }
      : s.mode === 'pickEnd'
        ? { kind: 'pickEnd', from: node(s.from).id }
        : { kind: 'route', from: node(s.from).id, to: node(s.to).id };
  return {
    ...INITIAL,
    mode,
    selected: s.selected === undefined ? null : node(s.selected).id,
    view: s.view === undefined || !d.views?.length ? null : d.views[s.view % d.views.length]!.id,
    hiddenTypes: new Set(s.hidden.map((i) => node(i).type)),
    query: s.query ?? null,
    peek: s.peek === undefined ? null : node(s.peek).type,
  };
}

const playing = fc.tuple(fc.oneof(laidOut(), laidOut(['sequence'])), seed).map(([d, s]) => {
  const scene = toScene(d);
  const graph = buildGraph(d.draft.nodes.map((n) => n.id), d.draft.edges, { timed: d.draft.kind === 'sequence' });
  const state = explorer(d.draft, s);
  const em = emphasis(d.draft, graph, state);
  return { d, scene, state, em, flow: flowOf(scene, graph, state, em) };
});

describe('what plays', () => {
  it('play is offered exactly when there is something to play', () =>
    fc.assert(
      fc.property(playing, ({ state, em, flow }) => {
        expect(hasFlow(state, em)).toBe(flow.pulses.length > 0);
      }),
      { numRuns: 300 },
    ));

  it('only connections the explorer shows play, each of them once', () =>
    fc.assert(
      fc.property(playing, ({ scene, state, em, flow }) => {
        const focused = state.mode.kind === 'route' || state.selected !== null;
        const expected = scene.edges.filter((e) => (focused ? em.edges.get(e.id)!.tint : !em.edges.get(e.id)!.dim)).map((e) => e.id);
        expect(flow.pulses.map((p) => p.id).sort()).toEqual(expected.sort());
      }),
      { numRuns: 300 },
    ));

  it('a pulse leaves from its edge’s start, lands on its end, and lights the card or bar it lands on', () =>
    fc.assert(
      fc.property(playing, ({ d, scene, flow }) => {
        const typeOf = new Map(d.draft.nodes.map((n) => [n.id, n.type]));
        for (const p of flow.pulses) {
          const e = scene.edges.find((x) => x.id === p.id)!;
          const end = e.points.at(-1)!;
          expect(p.path[0]).toEqual(e.points[0]);
          expect(p.path.at(-1)).toEqual(end);
          expect(p.tint).toBe(e.tone === 'error' ? 'failure' : typeOf.get(e.from));
          if (scene.kind === 'sequence') {
            const under = scene.activations.filter((a) => a.node === e.to && end.y >= a.rect.y - 2 && end.y <= a.rect.y + a.rect.height + 2);
            expect(!!p.glow).toBe(under.length > 0);
            if (p.glow) expect(under.filter((a) => a.depth === Math.max(...under.map((b) => b.depth))).map((a) => a.rect)).toContainEqual(p.glow.rect);
          } else {
            expect(p.glow!.rect).toEqual(d.waterfall?.spans[e.to]!.bar ?? d.nodes[e.to]);
            expect(p.glow!.tint).toBe(typeOf.get(e.to));
          }
        }
      }),
      { numRuns: 300 },
    ));
});
