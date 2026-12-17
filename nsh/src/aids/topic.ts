/** Topic sentences: the first sentence of a long, multi-sentence paragraph, which Electron
 * washes with the accent colour (`topic-sentences.mjs`). Sentences end where Electron's
 * fallback (used without `Intl.Segmenter`) ends them. */

const SENTENCE_MARKS = new Set([
  '.',
  '!',
  '?',
  '。',
  '！',
  '？',
  '｡',
  '．',
  '‼',
  '⁇',
  '⁈',
  '⁉',
  '…',
]);
const CLOSING_MARKS = new Set([
  '"',
  "'",
  '”',
  '’',
  '»',
  '›',
  '）',
  '」',
  '』',
  '】',
  '〕',
  '〉',
  '》',
  '］',
  '｝',
  '〟',
  '〞',
  '〗',
  ')',
  ']',
  '}',
]);
const ASCII_LETTER_OR_DOT = /[A-Za-z.]/;
const WHITESPACE = /\s/u;
const ABBREVIATIONS = new Set([
  'a.m',
  'approx',
  'aug',
  'cf',
  'dept',
  'dec',
  'dr',
  'e.g',
  'eq',
  'est',
  'etc',
  'fig',
  'feb',
  'jan',
  'jr',
  'jul',
  'jun',
  'mar',
  'mr',
  'mrs',
  'ms',
  'no',
  'nov',
  'oct',
  'p.m',
  'prof',
  'sep',
  'sept',
  'sr',
  'st',
  'vs',
  'inc',
  'i.e',
  'u.s',
  'u.k',
  'al',
]);

function trimWhitespaceEnd(text: string, end: number): number {
  while (end > 0 && WHITESPACE.test(text[end - 1])) end--;
  return end;
}

function firstTextOffset(text: string): number {
  for (let index = 0; index < text.length; index++) if (!WHITESPACE.test(text[index])) return index;
  return -1;
}

function afterClosingMarks(text: string, punctuationIndex: number): number {
  let end = punctuationIndex + 1;
  while (end < text.length && CLOSING_MARKS.has(text[end])) end++;
  return end;
}

function tokenBeforePeriod(text: string, punctuationIndex: number): string {
  let start = punctuationIndex;
  while (start > 0 && ASCII_LETTER_OR_DOT.test(text[start - 1])) start--;
  return text.slice(start, punctuationIndex + 1);
}

function nextNonWhitespace(text: string, offset: number): number {
  let index = offset;
  while (index < text.length && WHITESPACE.test(text[index])) index++;
  return index < text.length ? index : -1;
}

/** Whether the period at `punctuationIndex` ends no sentence: a decimal point, an ellipsis,
 * an abbreviation, an initial, or a sentence that goes on in lower case. */
function falsePeriodBoundary(text: string, punctuationIndex: number, boundary: number): boolean {
  const next = text[punctuationIndex + 1];
  const previous = text[punctuationIndex - 1];
  if (next && /\d/u.test(next) && previous && /\d/u.test(previous)) return true;
  if (next === '.') return true;
  const token = tokenBeforePeriod(text, punctuationIndex);
  const normalized = token.toLowerCase().replace(/\.+$/u, '');
  if (ABBREVIATIONS.has(normalized)) return true;
  if (/^(?:[A-Za-z]\.){2,}$/u.test(token)) return true;
  if (/^[A-Za-z]\.$/u.test(token)) return true;
  const nextIndex = nextNonWhitespace(text, boundary);
  return nextIndex >= 0 && /[a-z]/u.test(text[nextIndex]) && nextIndex > boundary;
}

/** The UTF-16 offset just after the first sentence of `text`, trailing spaces left out. */
export function firstSentenceLength(text: string): number {
  const first = firstTextOffset(text);
  if (first < 0) return 0;
  for (let index = first; index < text.length; index++) {
    const mark = text[index];
    if (!SENTENCE_MARKS.has(mark)) continue;
    const end = afterClosingMarks(text, index);
    if (mark === '.' && falsePeriodBoundary(text, index, end)) continue;
    return trimWhitespaceEnd(text, end);
  }
  return trimWhitespaceEnd(text, text.length);
}

const CJK_GLOBAL = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/** The end of the topic sentence of `text`, or 0: only paragraphs of more than 60 words (a
 * CJK character counts half) with a sentence after the first have one. */
export function topicSentenceLength(text: string): number {
  if (!text) return 0;
  const characters = text.match(CJK_GLOBAL)?.length ?? 0;
  const words =
    text.replace(CJK_GLOBAL, ' ').match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  if (words + characters / 2 <= 60) return 0;
  const end = firstSentenceLength(text);
  return text.slice(end).trim() ? end : 0;
}

/** Whether a paragraph's source text may carry a topic sentence: one that starts in lower
 * case goes on from the page or column before, and a short numbered note belongs to the
 * apparatus (Electron's `topicParagraphBoxes` eligibility, judged on the paragraph alone). */
export function topicEligible(source: string, fontSize?: number, bodySize?: number): boolean {
  const start = source.trimStart();
  if (/^\p{Ll}/u.test(start)) return false;
  if (fontSize && bodySize && fontSize < bodySize * 0.9 && /^\d{1,3}(?!\d)/u.test(start))
    return false;
  return true;
}
