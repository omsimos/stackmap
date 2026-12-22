import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { activations } from '../src/sequence';
import { anyMessages, callTree, everyList } from './sequence-arbitraries';
import { BAR_RULES, brokenRules } from './sequence-rules';

const RULES = Object.keys(BAR_RULES);

describe('activation bars', () => {
  it(`keep every rule for every list of four messages between three participants: ${RULES.join('; ')}`, () => {
    const broken = new Map<string, string>();
    for (const messages of everyList(4))
      for (const rule of brokenRules(messages, activations(messages))) if (!broken.has(rule)) broken.set(rule, messages.map((m) => `${m.from}→${m.to} ${m.kind}`).join(', '));
    expect(Object.fromEntries(broken)).toEqual({});
  });

  it('keep them for longer lists between more participants', async () => {
    await fc.assert(
      fc.property(anyMessages, (messages) => {
        expect(brokenRules(messages, activations(messages))).toEqual([]);
      }),
      { numRuns: 4000 },
    );
  });

  it('never move or go away as messages follow', async () => {
    await fc.assert(
      fc.property(anyMessages, (messages) => {
        const starts = (n: number) => activations(messages.slice(0, n)).map(({ participant, depth, from }) => ({ participant, depth, from }));
        for (let n = 1; n < messages.length; n++) expect(starts(n + 1).slice(0, starts(n).length)).toEqual(starts(n));
      }),
    );
  });

  it('of a program’s calls run from each call to its answer, one per call, all on the lifeline', async () => {
    await fc.assert(
      fc.property(callTree, (messages) => {
        const calls = messages.filter((m) => m.kind !== 'async' && m.from !== m.to);
        const open: number[] = [];
        const spans = calls.flatMap((m, row) => (m.kind === 'return' ? [{ participant: m.from, depth: 0, from: open.pop()!, to: row }] : (open.push(row), [])));
        expect(activations(calls)).toEqual(spans.sort((x, y) => x.from - y.from));
      }),
      { numRuns: 300 },
    );
  });
});
