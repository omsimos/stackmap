/**
 * Where a JSON text first goes wrong. V8's JSON.parse message omits the position for some errors
 * ("Unexpected token '}'…"), so a small validating scanner finds it instead. Only called after
 * JSON.parse has already failed.
 */
export function locateJsonError(text: string): { line: number; column: number; expected: string } {
  let i = 0;
  const fail = (expected: string): never => {
    throw new Error(expected);
  };
  const ws = () => {
    while (i < text.length && ' \t\n\r'.includes(text[i]!)) i++;
  };
  const lit = (word: string) => (text.startsWith(word, i) ? void (i += word.length) : fail(`"${word}"`));
  const string = () => {
    if (text[i] !== '"') fail('a double-quoted string');
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i]! < ' ') fail('an escaped control character');
      if (text[i] === '\\') {
        i++;
        if (text[i] === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(i + 1, i + 5))) fail('4 hex digits after \\u');
          i += 4;
        } else if (!'"\\/bfnrt'.includes(text[i] ?? '')) fail('a valid escape');
      }
      i++;
    }
    if (text[i] !== '"') fail('a closing quote');
    i++;
  };
  const number = () => {
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
    if (!m) fail('a value');
    i += m![0].length;
  };
  const scalar = () => {
    const c = text[i];
    if (c === '"') return string();
    if (c === 't') return lit('true');
    if (c === 'f') return lit('false');
    if (c === 'n') return lit('null');
    number();
  };
  /** What closes each object and array still open, innermost last. A list, because nesting can go deeper than the call stack. */
  const open: ('}' | ']')[] = [];
  const key = () => {
    string();
    ws();
    if (text[i] !== ':') fail('":"');
    i++;
  };
  /** Closes everything that ends here, up to the next value or the end of the outermost one. */
  const afterValue = () => {
    for (let close = open.at(-1); close; close = open.at(-1)) {
      ws();
      if (text[i] === ',') {
        i++;
        ws();
        if (text[i] === close) fail(`another ${close === '}' ? 'property' : 'item'} (no trailing commas)`);
        if (close === '}') key();
        return;
      }
      if (text[i] !== close) fail(`"," or "${close}"`);
      i++;
      open.pop();
    }
  };
  const document = () => {
    do {
      ws();
      const close = text[i] === '{' ? '}' : text[i] === '[' ? ']' : null;
      if (close) {
        i++;
        ws();
        if (text[i] !== close) {
          open.push(close);
          if (close === '}') key();
          continue;
        }
        i++;
      } else scalar();
      afterValue();
    } while (open.length);
  };
  let expected = 'end of input';
  try {
    document();
    ws();
    if (i < text.length) fail('end of input');
  } catch (e) {
    expected = (e as Error).message;
  }
  const before = text.slice(0, i).split('\n');
  return { line: before.length, column: before.at(-1)!.length + 1, expected };
}
