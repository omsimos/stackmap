const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const CONTROL_IN_JSON = /[\u007f-\u009f]/g;

/**
 * Diagram text as it may reach a terminal: each C0/C1 control becomes U+FFFD, so an untrusted diagram can't send
 * escape sequences. One column replaces one column, so text measured before still fits.
 */
export const printable = (text: string) => text.replace(CONTROL, '�');

/** JSON as it may reach a terminal: JSON.stringify escapes the C0 controls but leaves DEL and C1 as they are. */
export const printableJson = (value: unknown) =>
  JSON.stringify(value, null, 2).replace(CONTROL_IN_JSON, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
