import { describe, expect, it } from 'vitest';
import type { DiagramDraft, DiagramEdge, DiagramNode } from '@stackmap/core';
import { validateDiagram } from '../src/index';

const span = (id: string, start: number, duration: number, over: Partial<DiagramNode> = {}): DiagramNode => ({ id, type: 'service', start, duration, card: { title: id }, ...over });
const starts = (from: string, to: string, over: Partial<DiagramEdge> = {}): DiagramEdge => ({ id: `${from}-${to}`, from, to, ...over });
const draft = (nodes: DiagramNode[], edges: DiagramEdge[] = [], over: Partial<DiagramDraft> = {}): DiagramDraft => ({ kind: 'waterfall', title: 'Trace', nodes, edges, ...over });
const found = (d: unknown) => validateDiagram(d).diagnostics.map(({ code, subject, allowedFixes }) => ({ code, subject, allowedFixes }));
const codes = (d: unknown) => found(d).map(({ code, subject }) => `${code}@${subject}`);

describe('waterfall rules', () => {
  it('accepts nested, parallel and instant spans, and jobs nothing starts', () => {
    expect(found(draft([span('request', 0, 100), span('a', 10, 50, { card: { title: 'a', tag: 'hit' } }), span('b', 10, 90), span('mark', 100, 0)], [starts('request', 'a'), starts('request', 'b'), starts('b', 'mark')]))).toEqual([]);
    expect(found(draft([span('lint', 0, 2), span('test', 0, 4.5)], [], { unit: 'min' }))).toEqual([]);
  });

  it('asks for both times of every span', () => {
    expect(found(draft([{ id: 'a', type: 'service', card: { title: 'a' } }]))).toEqual([
      { code: 'semantics/missing-time', subject: '/nodes/0', allowedFixes: ['add "start": when it begins, counted from the start of the whole'] },
      { code: 'semantics/missing-time', subject: '/nodes/0', allowedFixes: ['add "duration": how long it runs'] },
    ]);
  });

  it('keeps times out of the other kinds', () => {
    expect(codes({ ...draft([span('a', 0, 1)]), kind: 'architecture', unit: 's' })).toEqual(['semantics/time-for-kind@/unit', 'semantics/time-for-kind@/nodes/0/start', 'semantics/time-for-kind@/nodes/0/duration']);
  });

  it('starts each span once, and none from inside itself', () => {
    const nodes = ['a', 'b', 'c'].map((id) => span(id, 0, 1));
    expect(codes(draft(nodes, [starts('a', 'c'), starts('b', 'c')]))).toEqual(['semantics/span-parent@/edges/1']);
    expect(codes(draft(nodes, [starts('a', 'b'), starts('b', 'c'), starts('c', 'a')]))).toEqual(['semantics/span-parent@/edges/2']);
    expect(codes(draft(nodes, [starts('a', 'a')]))).toEqual(['semantics/span-parent@/edges/0']);
  });

  it('suggests only a span that can still be started', () => {
    const nodes = [span('load-1', 0, 1), span('load-2', 0, 1), span('root', 0, 1)];
    const unknown = found(draft(nodes, [starts('root', 'load-1'), starts('load-1', 'load-3')]))[0]!;
    expect(unknown.allowedFixes).toEqual(['use "load-2"', 'add node "load-3" or remove the edge']);
  });

  it('warns about a span that starts before the one that starts it, and moves what is inside along', () => {
    const nodes = [span('a', 10, 20), span('b', 4, 5), span('c', 5, 1)];
    expect(found(draft(nodes, [starts('a', 'b')])).filter((x) => x.code !== 'semantics/late-start')).toEqual([{ code: 'semantics/starts-before-parent', subject: '/nodes/1/start', allowedFixes: ['set "start" to 10'] }]);
    expect(found(draft(nodes, [starts('a', 'b'), starts('b', 'c')]))[0]!.allowedFixes).toEqual(['add 6 to the "start" of "b" and of every span inside it']);
  });

  it('warns about a span that outlasts the one that waits for it, unless it is async', () => {
    const nodes = [span('a', 0, 10), span('b', 4, 8)];
    expect(found(draft(nodes, [starts('a', 'b')]))).toEqual([{ code: 'semantics/outlasts-parent', subject: '/nodes/1/duration', allowedFixes: ['mark the edge "a-b" "kind": "async" if nothing waits for it', 'set "duration" to 6'] }]);
    expect(found(draft(nodes, [starts('a', 'b', { kind: 'async' })]))).toEqual([]);
  });

  it('takes fractions for what they are: 0.1 + 0.2 ends with 0.3', () => {
    expect(found(draft([span('a', 0, 0.3), span('b', 0.1, 0.2)], [starts('a', 'b')]))).toEqual([]);
  });

  it('reads starts as written, without what adding them up leaves behind', () => {
    expect(found(draft([span('a', 0, 2), span('p', 0.8, 1), span('b', 0.7 + 0.1, 0.5)], [starts('a', 'p'), starts('p', 'b')]))).toEqual([]);
  });

  it('keeps the distances between starts read off a clock in microseconds', () => {
    const clock = 1_767_312_000_123_456;
    const allowedFixes = [`subtract ${clock} from every "start"`];
    expect(found(draft([span('a', clock + 900, 20), span('b', clock, 1000)], [starts('b', 'a')], { unit: 'us' }))).toEqual([
      { code: 'schema/too_big', subject: '/nodes/0/start', allowedFixes },
      { code: 'schema/too_big', subject: '/nodes/1/start', allowedFixes },
    ]);
    expect(found(draft([span('a', 0, 20), span('b', clock, 1000)]))[0]!.allowedFixes).toEqual(['make "start" at most 1000000000000000']);
  });

  it('tells times counted from elsewhere, such as a clock, to start at zero', () => {
    const clock = 1_767_225_600_000;
    expect(found(draft([span('a', clock, 100), span('b', clock + 5, 20)], [starts('a', 'b')]))).toEqual([{ code: 'semantics/late-start', subject: '/nodes', allowedFixes: [`subtract ${clock} from every "start"`] }]);
  });

  it('has no groups, lanes, phases, labels, replies or directions', () => {
    const d = draft([span('a', 0, 10, { group: 'g', lane: 'l', card: { title: 'a', rows: [{ label: 'x', value: 'y' }] } }), span('b', 0, 5)], [starts('a', 'b', { kind: 'return', label: 'calls' })], {
      direction: 'DOWN',
      density: 'compact',
      groups: [{ id: 'g', label: 'G' }],
      lanes: [{ id: 'l', label: 'L' }],
      phases: [{ id: 'p', label: 'P', nodes: ['a'] }],
    });
    expect(found(d)).toEqual([
      { code: 'semantics/lane-for-kind', subject: '/nodes/0/lane', allowedFixes: ['remove "lane"'] },
      { code: 'semantics/card-section-for-kind', subject: '/nodes/0/card/rows', allowedFixes: ['remove "rows"', 'move the detail into an evidence note'] },
      { code: 'semantics/density-ignored', subject: '/density', allowedFixes: ['remove "density"'] },
      { code: 'semantics/lanes-for-kind', subject: '/lanes', allowedFixes: ['remove "lanes"'] },
      { code: 'semantics/direction-ignored', subject: '/direction', allowedFixes: ['remove "direction"'] },
      { code: 'semantics/groups-for-kind', subject: '/groups', allowedFixes: ['remove "groups" and the "group" of its nodes'] },
      { code: 'semantics/phases-for-kind', subject: '/phases', allowedFixes: ['remove "phases"'] },
      { code: 'semantics/edge-kind-for-kind', subject: '/edges/0/kind', allowedFixes: ['remove "kind"'] },
      { code: 'semantics/edge-label-for-kind', subject: '/edges/0/label', allowedFixes: ['remove "label"'] },
    ]);
  });
});
