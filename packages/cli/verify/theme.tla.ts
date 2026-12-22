import { resolveTheme, type ThemeChoice, type ThemeIo } from '../src/view/theme.ts';

// The real theme query on a fake terminal. Its reply can come whole, in two chunks, after typed keys, late or never.
type Chunk = '\x1b]11;rgb:ffff/ffff/ffff\x07' | '\x1b]11;rgb:00' | '00/0000/0000\x07' | 'q';
const MAX_CHUNKS = 3;

let raw: boolean;
let flowing: boolean | null;
let writable: boolean;
let listeners: ((chunk: string) => void)[] = [];
let timer: (() => void) | null = null;
let found: { raw: boolean; flowing: boolean | null } | null = null;
let theme: string | null = null;
let answers = 0;
let chunks = 0;

globalThis.setTimeout = ((run: () => void) => {
  timer = run;
  return 1;
}) as unknown as typeof setTimeout;
globalThis.clearTimeout = (() => {
  timer = null;
}) as unknown as typeof clearTimeout;

const input = {
  isTTY: true,
  get isRaw() {
    return raw;
  },
  get readableFlowing() {
    return flowing;
  },
  setRawMode(on: boolean) {
    raw = on;
  },
  on(_event: 'data', listener: (chunk: string) => void) {
    listeners = [...listeners, listener];
  },
  removeListener(_event: 'data', listener: (chunk: string) => void) {
    listeners = listeners.filter((l) => l !== listener);
  },
  resume() {
    flowing = true;
  },
  pause() {
    flowing = false;
  },
} as unknown as ThemeIo['input'];
const output = {
  write() {
    if (!writable) throw new Error('EPIPE');
  },
} as unknown as ThemeIo['output'];

/** @fair */
export const ask = (choice: ThemeChoice, colorFgBg: '0;15' | '15;0' | null) => {
  if (found) return;
  found = { raw, flowing };
  void resolveTheme(choice, { input, output, env: colorFgBg === null ? {} : { COLORFGBG: colorFgBg } }).then((answer) => {
    theme = answer;
    answers++;
  });
};
export const receive = (chunk: Chunk) => {
  if (chunks === MAX_CHUNKS || listeners.length === 0) return;
  chunks++;
  for (const listener of listeners) listener(chunk);
};
/** @fair */
export const timeOut = () => {
  if (!timer) return;
  const run = timer;
  timer = null;
  run();
};

export const leavesTheInputAsItFoundIt = () =>
  !found || theme === null || (raw === found.raw && listeners.length === 0 && (flowing === true) === (found.flowing === true));
export const leavesNoTimer = () => theme === null || timer === null;
export const listensOnlyInRawMode = () => listeners.length === 0 || raw;
export const answersOnce = () => answers <= 1;
/** @eventually */
export const answersInTheEnd = () => theme === 'dark' || theme === 'light';
