import type { DiagramEdge } from '@stackmap/core';
import type { Bar } from '../src/sequence';

export type Message = Pick<DiagramEdge, 'id' | 'from' | 'to' | 'kind'>;

const isSelf = (m: Message) => m.from === m.to;
const isReply = (m: Message) => !isSelf(m) && m.kind === 'return';
const isCall = (m: Message) => !isSelf(m) && !isReply(m);
const isBlocking = (m: Message) => isCall(m) && m.kind !== 'async';
const covers = (b: Bar, row: number) => b.from <= row && row <= b.to;

/** For each blocking call, the row of the reply that answers it: the first left over for it, latest call first. */
function answers(messages: Message[]): Map<number, number> {
  const answered = new Map<number, number>();
  messages.forEach((reply, row) => {
    if (!isReply(reply)) return;
    const call = messages.findLastIndex((m, r) => r < row && isBlocking(m) && !answered.has(r) && m.from === reply.to && m.to === reply.from);
    if (call >= 0) answered.set(call, row);
  });
  return answered;
}

/** Whether, as message `row` goes out, `who` is held up by `whom`: by a call to them, or to someone they hold up. */
function heldUpBy(messages: Message[], row: number, who: string, whom: string): boolean {
  const answered = answers(messages);
  const open = messages.filter((m, r) => r < row && isBlocking(m) && !((answered.get(r) ?? Infinity) < row));
  const held = new Set([who]);
  for (const p of held) for (const m of open) if (m.from === p) held.add(m.to);
  return who !== whom && held.has(whom);
}

/** What a reader takes activation bars to say, each rule by the way it reads on the page. */
export const BAR_RULES: Record<string, (messages: Message[], bars: Bar[]) => boolean> = {
  'a bar runs from one message of its participant to another, forwards': (messages, bars) =>
    bars.every((b) => b.from <= b.to && [b.from, b.to].every((row) => messages[row] !== undefined && [messages[row].from, messages[row].to].includes(b.participant))),

  'a call lands on a bar': (messages, bars) => messages.every((m, row) => !isCall(m) || bars.some((b) => !b.self && b.participant === m.to && covers(b, row))),

  'no two bars of a participant lie on top of each other, a self-call’s included': (messages, bars) =>
    messages.every((_, row) => {
      const open = bars.filter((b) => covers(b, row)).map((b) => `${b.participant} ${b.depth}`);
      return new Set(open).size === open.length;
    }),

  'a self-call steps right of every bar open around it': (_, bars) =>
    bars.every((s) => !s.self || bars.every((b) => b.self || b.participant !== s.participant || !covers(b, s.from) || b.depth < s.depth)),

  'a participant with work under way sends and receives on its bar, until it replies': (messages, bars) =>
    messages.every((m, row) =>
      [m.from, m.to].every((p) => {
        const own = bars.filter((b) => !b.self && b.participant === p);
        if (own.some((b) => covers(b, row)) || !own.some((b) => b.from < row)) return true;
        const last = messages[Math.max(...own.filter((b) => b.from < row).map((b) => b.to))]!;
        return isReply(last) && last.from === p;
      }),
    ),

  'a caller stays on the bar it called from until it is answered, unless it replies first': (messages, bars) =>
    [...answers(messages)].every(([call, reply]) => {
      const caller = messages[call]!.from;
      if (messages.slice(call, reply).some((m) => isReply(m) && m.from === caller)) return true;
      return bars.every((b) => b.self || b.participant !== caller || !covers(b, call) || b.from === call || b.to >= reply);
    }),

  'a callback opens a bar of its own': (messages, bars) =>
    messages.every((m, row) => !isBlocking(m) || bars.some((b) => b.participant === m.to && b.from === row) || !heldUpBy(messages, row, m.to, m.from)),

  'asking again without a reply opens no second bar, unless the callee is held up by the caller': (messages, bars) =>
    messages.every((m, row) => {
      if (!isCall(m)) return true;
      const own = bars.filter((b) => !b.self && b.participant === m.to);
      const waiting = own.some((b) => messages[b.from]!.from === m.from && b.from < row && covers(b, row));
      return !waiting || !own.some((b) => b.from === row) || (isBlocking(m) && heldUpBy(messages, row, m.to, m.from));
    }),

  'a reply ends the bar of the call it answers, and what is nested in it': (messages, bars) =>
    messages.every((m, row) => {
      if (!isReply(m)) return true;
      const open = bars.filter((b) => !b.self && b.participant === m.from && covers(b, row)).sort((a, b) => a.depth - b.depth);
      const asked = open.findLastIndex((b) => messages[b.from]!.from === m.to);
      return open.slice(asked < 0 ? -1 : asked).every((b) => b.to === row);
    }),
};

export const brokenRules = (messages: Message[], bars: Bar[]) => Object.keys(BAR_RULES).filter((rule) => !BAR_RULES[rule]!(messages, bars));
