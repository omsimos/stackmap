import { activations, type Bar } from '../src/sequence';
import { brokenRules, type Message } from '../test/sequence-rules';

// A sequence diagram read one message at a time: anyone may call anyone, and answer whoever is waiting on them. The
// real activations() draws the bars after each message, so this checks how bars change as a diagram grows, not only
// the finished ones. Async messages, self-calls and replies to nothing are left to the exhaustive test beside the
// shared rules.

type Participant = 'a' | 'b' | 'c';
const MESSAGES = 5;

let sent: Message[] = [];
let bars: Bar[] = [];
let broken: string[] = [];

/** Names are interchangeable, so the first message is always a→b. */
const namedInOrder = (from: Participant, to: Participant) => sent.length > 0 || (from === 'a' && to === 'b');
const count = (kind: 'sync' | 'return', from: Participant, to: Participant) => sent.filter((m) => m.kind === kind && m.from === from && m.to === to).length;

const say = (from: Participant, to: Participant, kind: 'sync' | 'return') => {
  sent = [...sent, { id: `m${sent.length}`, from, to, kind }];
  bars = activations(sent);
  broken = brokenRules(sent, bars);
};
export const call = (from: Participant, to: Participant) => {
  if (from !== to && sent.length < MESSAGES && namedInOrder(from, to)) say(from, to, 'sync');
};
export const answer = (from: Participant, to: Participant) => {
  if (from !== to && sent.length < MESSAGES && count('sync', to, from) > count('return', from, to)) say(from, to, 'return');
};

export const everyRuleHolds = () => broken.length === 0;

/** @always */
export const barsStayWhereTheyBegan = (before: { bars: Bar[] }) =>
  before.bars.every((b, i) => bars[i]?.participant === b.participant && bars[i]?.depth === b.depth && bars[i]?.from === b.from);

/** @always */
export const barsNeverShrink = (before: { bars: Bar[] }) => before.bars.every((b, i) => bars[i] !== undefined && bars[i].to >= b.to);
