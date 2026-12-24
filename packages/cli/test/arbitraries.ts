import * as fc from 'fast-check';

export const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const PLAIN = [...'abcdefgXYZ 0123456789-_/.'];
const WIDE = ['注', '文', '한', '🚚', '❤️', '👩‍💻', '🇵🇭', 'ｗ'];
const JOINED = ['é', 'e\u0301', 'ﷺ', 'ก็'];
const CONTROLS = ['\x1b', '\x1b]52;c;aGk=\x07', '\x1b[2J', '\x07', '\x00', '\x7f', '\u009b31m', '\t'];

const character = fc.oneof(
  { weight: 8, arbitrary: fc.constantFrom(...PLAIN) },
  { weight: 2, arbitrary: fc.constantFrom(...WIDE) },
  { weight: 1, arbitrary: fc.constantFrom(...JOINED) },
  { weight: 2, arbitrary: fc.constantFrom(...CONTROLS) },
);

/** Text the schema takes, of plain, wide and joined characters and of terminal controls. */
export const text = (maxLength = 14) =>
  fc
    .array(character, { minLength: 1, maxLength })
    .map((parts) => parts.join(''))
    .filter((s) => /[^\s\u0000-\u001f\u007f-\u009f]/.test(s));

/** Strings JSON and HTML treat specially, inside any other text. */
export const markup = fc
  .array(
    fc.oneof(
      fc.constantFrom('</script>', '<script>', '<!--', '-->', '</head>', '</body>', '<title>', '</title>', '$&', '$$', "$'", '$`', '$1', '$<n>', '&amp;', '"', "'", '\\', '\u2028', '\u2029', '\ud800', '\0', '\n'),
      fc.string({ unit: 'binary', maxLength: 6 }),
    ),
    { maxLength: 8 },
  )
  .map((parts) => parts.join(''));
