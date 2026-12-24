// `listen` (../src/serve.ts) is private and binds real sockets, so `refuse` and `bind` are its two event handlers.
// test/serve-port.property.test.ts holds the real one to the same rule.
type Asked = 0 | 1 | 80 | 4400 | 65515 | 65516 | 65517 | 65534 | 65535;
type Busy = 0 | 1 | 2 | 18 | 19 | 20 | 21;
const ATTEMPTS = 20;
const LAST_PORT = 65535;

let asked: Asked;
/** how many ports are taken, counted up from the one asked for */
let busy: Busy;
let tried = 0;
let left = ATTEMPTS;
let outcome: 'trying' | 'bound' | 'refused' = 'trying';
let handlers = 1;

const port = () => asked + tried;
const taken = () => asked !== 0 && tried < busy;

/** @fair */
export const refuse = () => {
  if (outcome !== 'trying' || !taken()) return;
  handlers--;
  if (left > 1 && port() < LAST_PORT) {
    tried++;
    left--;
    handlers++;
  } else outcome = 'refused';
};
/** @fair */
export const bind = () => {
  if (outcome !== 'trying' || taken()) return;
  handlers--;
  outcome = 'bound';
};

export const triesOnlyRealPorts = () => port() <= LAST_PORT;
export const triesAtMostTwenty = () => tried < ATTEMPTS;
export const bindsTheFirstFreePort = () => outcome !== 'bound' || asked === 0 || tried === busy;
export const givesUpOnlyWhenNoneIsFree = () => outcome !== 'refused' || busy >= ATTEMPTS || asked + busy > LAST_PORT;
export const waitsWithOnePairOfHandlers = () => handlers === (outcome === 'trying' ? 1 : 0);
/** @eventually */
export const answers = () => outcome !== 'trying';
