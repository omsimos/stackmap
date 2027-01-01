import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compareDiagrams, convertTime, formatTime, ownTime, spanRows, timeTicks, type DiagramDraft } from '../src/index';

type Span = [id: string, start: number, duration: number, parent?: string];
const draft = (spans: Span[], over: Partial<DiagramDraft> = {}): DiagramDraft => ({
  kind: 'waterfall',
  title: 'Trace',
  nodes: spans.map(([id, start, duration]) => ({ id, type: 'service', start, duration, card: { title: id } })),
  edges: spans.flatMap(([id, , , parent]) => (parent ? [{ id: `${parent}-${id}`, from: parent, to: id }] : [])),
  ...over,
});

describe('a time', () => {
  it.each([
    [0, 'ms', '0 ms'],
    [9, 'ms', '9 ms'],
    [0.4567, 'ms', '0.457 ms'],
    [999.6, 'ms', '1000 ms'],
    [1240, 'ms', '1.24 s'],
    [1500, 'us', '1.5 ms'],
    [2_500_000, 'us', '2.5 s'],
    [125_000, 'ms', '125 s'],
    [90, 's', '90 s'],
    [7.25, 'min', '7.25 min'],
    [36, 'h', '36 h'],
    [1200, 'd', '1200 d'],
  ] as const)('%d %s reads %s', (value, unit, text) => expect(formatTime(value, unit)).toBe(text));

  it('keeps its value in another unit and back', async () => {
    expect(convertTime(1.5, 's', 'ms')).toBe(1500);
    expect(convertTime(90, 'min', 'h')).toBe(1.5);
    await fc.assert(
      fc.property(fc.nat(1e6), (n) => {
        expect(convertTime(convertTime(n, 'ms', 'h'), 'h', 'ms')).toBeCloseTo(n, 4);
      }),
    );
  });
});

it('rows are each span above those it starts, and those by start, then as written', () => {
  const d = draft([['late', 50, 5, 'root'], ['root', 0, 100], ['deep', 12, 2, 'early'], ['early', 10, 5, 'root'], ['twin', 50, 1, 'root'], ['other', 0, 3]]);
  expect(spanRows(d).map(({ id, depth }) => `${depth}${id}`)).toEqual(['0root', '1early', '2deep', '1late', '1twin', '0other']);
});

it('own time is what none of the spans it started cover, counting overlaps once', () => {
  const d = draft([['root', 0, 100], ['a', 10, 20, 'root'], ['b', 20, 30, 'root'], ['c', 25, 5, 'root'], ['after', 90, 50, 'root'], ['leaf', 0, 7, 'a']]);
  expect(ownTime(d, 'root')).toBe(50);
  expect(ownTime(d, 'a')).toBe(20);
  expect(ownTime(d, 'leaf')).toBe(7);
});

it('ticks are round, evenly spaced, and run from 0 to no further than the end', async () => {
  expect(timeTicks(1396, 8)).toEqual([0, 200, 400, 600, 800, 1000, 1200]);
  expect(timeTicks(0.3, 3)).toEqual([0, 0.1, 0.2, 0.3]);
  expect(timeTicks(0, 8)).toEqual([0]);
  expect(timeTicks(Number.MIN_VALUE, 8)).toEqual([0]);
  await fc.assert(
    fc.property(fc.double({ min: 1e-6, max: 1e15, noNaN: true }), (end) => {
      const ticks = timeTicks(end, 8);
      expect(ticks.length).toBeGreaterThan(3);
      expect(ticks.length).toBeLessThanOrEqual(9);
      expect(ticks.at(-1)!).toBeLessThanOrEqual(end * (1 + 1e-9));
    }),
  );
});

describe('comparing two waterfalls', () => {
  const before = draft([['root', 0, 100], ['a', 10, 40, 'root'], ['b', 20, 10, 'a'], ['gone', 60, 10, 'root']]);

  it('tells when a span ran before, in the unit of the later one', () => {
    const after = draft([['root', 0, 0.1], ['a', 0.01, 0.02, 'root'], ['b', 0.02, 0.01, 'a'], ['gone', 0.06, 0.01, 'root']], { unit: 's' });
    const { changes } = compareDiagrams(before, after);
    expect(Object.keys(changes.nodes)).toEqual(['a']);
    expect(changes.nodes.a).toEqual({ status: 'changed', fields: [{ field: 'Duration', before: '0.04 s', after: '0.02 s' }], was: { start: 0.01, duration: 0.04 } });
  });

  it('draws what starts a span now, and says what did', () => {
    const after = draft([['root', 0, 100], ['a', 10, 40, 'root'], ['b', 20, 10, 'root']]);
    const { draft: both, changes } = compareDiagrams(before, after);
    expect(changes.nodes.b!.fields).toEqual([{ field: 'Started by', before: 'a', after: 'root' }]);
    expect(changes.nodes.b!.was).toBeUndefined();
    expect(both.edges.filter((e) => e.to === 'b').map((e) => e.from)).toEqual(['root']);
    expect(spanRows(both).map((r) => r.id)).toEqual(['root', 'a', 'b', 'gone']);
  });
});
