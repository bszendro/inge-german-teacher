// Builds the context sent to the LLM for a looked-up word.

const LONG_PARAGRAPH = 1200;
const SENTENCE_END = /[.!?…]["»“”')\]]*\s+/g;

export interface LookupContext {
  title: string;
  paragraph: string;
  /** The sentence containing the word, with the word wrapped in «». */
  markedSentence: string;
}

/** [start, end) ranges of the sentences in `text`. */
function sentenceRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = 0;
  for (const m of text.matchAll(SENTENCE_END)) {
    const end = m.index! + m[0].length;
    ranges.push([start, end]);
    start = end;
  }
  if (start < text.length) ranges.push([start, text.length]);
  return ranges;
}

export function buildContext(title: string, fieldText: string, offset: number, word: string): LookupContext {
  // Paragraphs are the lines of the field text.
  let pStart = fieldText.lastIndexOf("\n", offset - 1) + 1;
  let pEnd = fieldText.indexOf("\n", offset);
  if (pEnd < 0) pEnd = fieldText.length;
  const para = fieldText.slice(pStart, pEnd);
  const rel = offset - pStart;

  const ranges = sentenceRanges(para);
  const i = Math.max(0, ranges.findIndex(([s, e]) => rel >= s && rel < e));
  const [s, e] = ranges[i];
  const sentence = para.slice(s, e);
  const wordAt = rel - s;
  const markedSentence = (sentence.slice(0, wordAt) + "«" + word + "»" + sentence.slice(wordAt + word.length)).trim();

  let paragraph = para;
  if (para.length > LONG_PARAGRAPH) {
    const from = ranges[Math.max(0, i - 2)][0];
    const to = ranges[Math.min(ranges.length - 1, i + 2)][1];
    paragraph = para.slice(from, to);
  }
  return { title, paragraph: paragraph.trim(), markedSentence };
}

const QUOTES = [`"“”„«»`, `'‘’‚‹›`];

/**
 * The article's own wording of a sentence quoted by the LLM, or null if it isn't in the article.
 * Spacing and quote style may differ; a match never crosses paragraphs.
 */
export function findSentence(fields: string[], quoted: string): string | null {
  const pattern = new RegExp(
    [...quoted.trim().replace(/\s+/g, " ")].map((ch) => {
      if (ch === " ") return "[^\\S\\n]+";
      const quotes = QUOTES.find((q) => q.includes(ch));
      return quotes ? `[${quotes}]` : ch.replace(/[.*+?^${}()|[\]\\]/, "\\$&");
    }).join(""),
    "u",
  );
  for (const text of fields) {
    const found = pattern.exec(text);
    if (found) return found[0];
  }
  return null;
}
