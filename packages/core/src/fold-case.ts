// A capital sigma lower-cases to ς where a word ends and to σ elsewhere, so part of a word would not match the whole.
/** Text as a search compares it: without case. */
export const foldCase = (s: string) => s.toLowerCase().replaceAll('ς', 'σ');
