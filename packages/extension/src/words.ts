const WORD_CHAR = /[\p{L}\p{M}'’-]/u;

/** [start, end) of the word around `offset` in `text`, or null when `offset` isn't on a word. */
export function wordBounds(text: string, offset: number): [number, number] | null {
  let s = offset, e = offset;
  while (s > 0 && WORD_CHAR.test(text[s - 1])) s--;
  while (e < text.length && WORD_CHAR.test(text[e])) e++;
  return s === e ? null : [s, e];
}
