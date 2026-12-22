import type { DiagramDraft, DiagramEdge, EdgeKind } from '@stackmap/core';
import * as fc from 'fast-check';
import type { Message } from './sequence-rules';

const KINDS: EdgeKind[] = ['sync', 'async', 'return'];
const names = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

const between = (people: string[], length: number): fc.Arbitrary<Message[]> =>
  fc
    .array(fc.tuple(fc.constantFrom(...people), fc.constantFrom(...people), fc.constantFrom<EdgeKind>('sync', 'sync', ...KINDS)), { minLength: 1, maxLength: length })
    .map((ms) => ms.map(([from, to, kind], i) => ({ id: `m${i}`, from, to, kind: from === to ? 'sync' : kind })));

/** Messages in any order at all: replies to nothing, callbacks and repeated calls included. */
export const anyMessages = fc.constantFrom(1, 2, 3, 3, 3, 4, 5).chain((n) => between(names(n), 24));

/** Two or three participants who go on answering each call with a call and never reply: every round nests a bar deeper. */
export const chatter = fc.tuple(fc.integer({ min: 2, max: 3 }), fc.array(fc.nat(9), { minLength: 1, maxLength: 120, size: 'max' })).map(([people, steps]) => {
  let speaker = 0;
  return steps.map((step, i): Message => {
    const from = speaker;
    if (step > 0) speaker = (from + 1 + (step % (people - 1))) % people;
    return { id: `m${i}`, from: `p${from}`, to: `p${speaker}`, kind: 'sync' };
  });
});

/** Messages as a program makes them: every call is made by whoever is running and answered before its caller goes on. */
export const callTree = fc
  .record({ people: fc.integer({ min: 2, max: 5 }), steps: fc.array(fc.tuple(fc.nat(4), fc.constantFrom('call', 'call', 'answer', 'self', 'async')), { minLength: 1, maxLength: 24 }) })
  .map(({ people, steps }) => {
    const out: Message[] = [];
    const running = ['p0'];
    const send = (from: string, to: string, kind: EdgeKind) => out.push({ id: `m${out.length}`, from, to, kind });
    const answer = () => {
      const callee = running.pop()!;
      send(callee, running.at(-1)!, 'return');
    };
    for (const [to, step] of steps) {
      const [from, other] = [running.at(-1)!, `p${to % people}`];
      if (step === 'answer' && running.length > 1) answer();
      else if (step === 'self') send(from, from, 'sync');
      else if (step === 'async' && other !== from) send(from, other, 'async');
      else if (step === 'call' && !running.includes(other)) {
        send(from, other, 'sync');
        running.push(other);
      }
    }
    while (running.length > 1) answer();
    return out;
  })
  .filter((ms) => ms.length > 0);

/** Every list of up to `length` messages between three participants, whose names stand in for any others'. */
export function* everyList(length: number, before: Message[] = [], known = 1): Generator<Message[]> {
  if (before.length) yield before;
  if (before.length === length) return;
  for (let from = 0; from < known; from++)
    for (let to = 0; to < Math.min(3, known + 1); to++)
      for (const kind of from === to ? KINDS.slice(0, 1) : KINDS)
        yield* everyList(length, [...before, { id: `m${before.length}`, from: `p${from}`, to: `p${to}`, kind }], Math.max(known, to + 1));
}

const words = fc.constantFrom('POST /orders', 'ok', '注文を確定', 'publish order.placed v2', 'WWWWWWWWWWWWWWWWWWWWWWWW');

/** A sequence diagram over `messages`, some of them labelled, some in phases, some cards taller than others. */
export const sequenceOf = (messages: fc.Arbitrary<Message[]>): fc.Arbitrary<DiagramDraft> =>
  messages.chain((ms) =>
    fc
      .record({
        idle: fc.nat(2),
        tagged: fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }),
        labels: fc.array(fc.option(words, { nil: undefined, freq: 3 }), { minLength: ms.length, maxLength: ms.length }),
        cuts: fc.uniqueArray(fc.nat(ms.length), { maxLength: 6 }),
      })
      .map(({ idle, tagged, labels, cuts }): DiagramDraft => {
        const people = [...new Set([...ms.flatMap((m) => [m.from, m.to]), ...Array.from({ length: idle }, (_, i) => `idle${i}`)])].sort();
        const at = cuts.sort((a, b) => a - b);
        const bands = at.slice(1).flatMap((end, i) => (i % 2 === 0 ? [ms.slice(at[i], end)] : []));
        return {
          kind: 'sequence',
          title: 't',
          nodes: people.map((id, i) => ({ id, type: 'service', card: { title: id, ...(tagged[i] ? { subtitle: 's', tag: 'tag' } : {}) } })),
          edges: ms.map((m, i): DiagramEdge => ({ ...m, ...(labels[i] ? { label: labels[i] } : {}) })),
          ...(bands.length ? { phases: bands.map((b, i) => ({ id: `band${i}`, label: `Band ${i}`, edges: b.map((m) => m.id) })) } : {}),
        };
      }),
  );
