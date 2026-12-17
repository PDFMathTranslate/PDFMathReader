/** A word or the text between words, with its UTF-16 offset: what Electron reads from
 * `Intl.Segmenter(undefined, { granularity: 'word' })`, which NSH's QuickJS lacks. */
export interface WordSegment {
  segment: string;
  index: number;
  isWordLike: boolean;
}

const KANA_OR_HAN = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}';
/** Han text in pairs (most Chinese words are two characters; ICU's dictionary is not here),
 * kana in runs, and other letters and digits as words joined by inner apostrophes. */
const WORD = new RegExp(
  `\\p{Script=Han}{1,2}|\\p{Script=Hiragana}+|[\\p{Script=Katakana}\\u30fc]+|` +
    `(?:(?![${KANA_OR_HAN}])[\\p{L}\\p{M}\\p{N}_])+(?:['’](?:(?![${KANA_OR_HAN}])[\\p{L}\\p{M}\\p{N}_])+)*`,
  'gu',
);

/** The words of `text` and the runs between them, in order, covering all of it. */
export function wordSegments(text: string): WordSegment[] {
  const segments: WordSegment[] = [];
  let end = 0;
  WORD.lastIndex = 0;
  for (const match of text.matchAll(WORD)) {
    const index = match.index ?? 0;
    if (index > end)
      segments.push({ segment: text.slice(end, index), index: end, isWordLike: false });
    segments.push({ segment: match[0], index, isWordLike: true });
    end = index + match[0].length;
  }
  if (end < text.length) segments.push({ segment: text.slice(end), index: end, isWordLike: false });
  return segments;
}

const GRAPHEME = /\P{M}\p{M}*|\p{M}+/gu;

/** The user-perceived characters of `text`: a code point and the marks that follow it. */
export function graphemes(text: string): string[] {
  return text.match(GRAPHEME) ?? [];
}

/** CJK characters (Han, kana, Hangul) where Electron's aids treat words differently. */
export const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

const EXCEPTIONS = new Map([
  ['skis', 'ski'],
  ['skies', 'sky'],
  ['dying', 'die'],
  ['lying', 'lie'],
  ['tying', 'tie'],
  ['idly', 'idl'],
  ['gently', 'gentl'],
  ['ugly', 'ugli'],
  ['early', 'earli'],
  ['only', 'onli'],
  ['singly', 'singl'],
  ['sky', 'sky'],
  ['news', 'news'],
  ['howe', 'howe'],
  ['atlas', 'atlas'],
  ['cosmos', 'cosmos'],
  ['bias', 'bias'],
  ['andes', 'andes'],
]);
const POST_1A = new Set([
  'inning',
  'outing',
  'canning',
  'herring',
  'earring',
  'proceed',
  'exceed',
  'succeed',
]);
const DOUBLES = ['bb', 'dd', 'ff', 'gg', 'mm', 'nn', 'pp', 'rr', 'tt'];
const LI_ENDING = 'cdeghkmnrt';
const STEP2: Record<string, string> = {
  tional: 'tion',
  enci: 'ence',
  anci: 'ance',
  abli: 'able',
  entli: 'ent',
  izer: 'ize',
  ization: 'ize',
  ational: 'ate',
  ation: 'ate',
  ator: 'ate',
  alism: 'al',
  aliti: 'al',
  alli: 'al',
  fulness: 'ful',
  ousli: 'ous',
  ousness: 'ous',
  iveness: 'ive',
  iviti: 'ive',
  biliti: 'ble',
  bli: 'ble',
  ogi: 'og',
  fulli: 'ful',
  lessli: 'less',
  li: '',
};
const STEP3: Record<string, string> = {
  tional: 'tion',
  ational: 'ate',
  alize: 'al',
  icate: 'ic',
  iciti: 'ic',
  ical: 'ic',
  ful: '',
  ness: '',
  ative: '',
};
const STEP4 = [
  'al',
  'ance',
  'ence',
  'er',
  'ic',
  'able',
  'ible',
  'ant',
  'ement',
  'ment',
  'ent',
  'ism',
  'ate',
  'iti',
  'ous',
  'ive',
  'ize',
  'ion',
];
const vowel = (c: string | undefined) => !!c && 'aeiouy'.includes(c);
const hasVowel = (s: string) => /[aeiouy]/.test(s);

function regionAfter(word: string, from: number): number {
  for (let i = from + 1; i < word.length; i++)
    if (!vowel(word[i]) && vowel(word[i - 1])) return i + 1;
  return word.length;
}

function shortSyllableAt(word: string, end: number): boolean {
  const a = word[end - 3];
  const b = word[end - 2];
  const c = word[end - 1];
  if (end === 2) return vowel(b) && !vowel(c);
  return !vowel(a) && vowel(b) && !vowel(c) && !'wxY'.includes(c);
}

function longest(word: string, suffixes: string[]): string {
  let best = '';
  for (const s of suffixes) if (s.length > best.length && word.endsWith(s)) best = s;
  return best;
}

/** The Porter2 (Snowball English) stem of a word, used only to find where its root ends
 * (Electron's `english-stem.mjs`). */
export function stemEnglish(input: string): string {
  let word = input.toLowerCase().replace(/’/g, "'");
  if (word.length <= 2) return word;
  const exception = EXCEPTIONS.get(word);
  if (exception) return exception;
  if (word.startsWith("'")) word = word.slice(1);
  word = word.replace(/^y/, 'Y').replace(/([aeiouy])y/g, '$1Y');
  const prefix = /^(gener|commun|arsen)/.exec(word)?.[0];
  const r1 = prefix ? prefix.length : regionAfter(word, 0);
  const r2 = regionAfter(word, r1);
  const inR1 = (s: string) => word.length - s.length >= r1;
  const inR2 = (s: string) => word.length - s.length >= r2;
  const cut = (s: string, add = '') => {
    word = word.slice(0, word.length - s.length) + add;
  };
  const isShort = () => r1 >= word.length && shortSyllableAt(word, word.length);

  const s0 = longest(word, ["'s'", "'s", "'"]);
  if (s0) cut(s0);

  const s1a = longest(word, ['sses', 'ied', 'ies', 's', 'us', 'ss']);
  if (s1a === 'sses') cut(s1a, 'ss');
  else if (s1a === 'ied' || s1a === 'ies') cut(s1a, word.length > 4 ? 'i' : 'ie');
  else if (s1a === 's' && hasVowel(word.slice(0, -2))) cut(s1a);
  if (POST_1A.has(word)) return word;

  const s1b = longest(word, ['eed', 'eedly', 'ed', 'edly', 'ing', 'ingly']);
  if (s1b === 'eed' || s1b === 'eedly') {
    if (inR1(s1b)) cut(s1b, 'ee');
  } else if (s1b && hasVowel(word.slice(0, -s1b.length))) {
    cut(s1b);
    if (/(at|bl|iz)$/.test(word)) word += 'e';
    else if (DOUBLES.some((d) => word.endsWith(d))) word = word.slice(0, -1);
    else if (isShort()) word += 'e';
  }

  if (/[yY]$/.test(word) && word.length > 2 && !vowel(word[word.length - 2]))
    word = word.slice(0, -1) + 'i';

  const s2 = longest(word, Object.keys(STEP2));
  if (s2 && inR1(s2)) {
    const before = word[word.length - s2.length - 1];
    if (s2 === 'ogi') {
      if (before === 'l') cut(s2, 'og');
    } else if (s2 === 'li') {
      if (before && LI_ENDING.includes(before)) cut(s2);
    } else cut(s2, STEP2[s2]);
  }

  const s3 = longest(word, Object.keys(STEP3));
  if (s3 && inR1(s3) && (s3 !== 'ative' || inR2(s3))) cut(s3, STEP3[s3]);

  const s4 = longest(word, STEP4);
  if (s4 && inR2(s4) && (s4 !== 'ion' || /[st]$/.test(word.slice(0, -3)))) cut(s4);

  if (word.endsWith('e')) {
    if (inR2('e') || (inR1('e') && !shortSyllableAt(word, word.length - 1))) cut('e');
  } else if (word.endsWith('ll') && inR2('l')) cut('l');

  return word.replace(/Y/g, 'y');
}

/** A range of UTF-16 offsets into a text. */
export interface TextRange {
  start: number;
  end: number;
}

/** Runs of page text (one per line or per positioned piece) as one reading text. */
export interface PositionedRun {
  text: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

/** Where each run's text sits in the joined text. */
export interface RunPart {
  index: number;
  start: number;
  end: number;
}

/** Joins positioned runs into reading text, mending line-end hyphenation (Electron's
 * `joinLogicalRuns`). */
export function joinLogicalRuns(runs: PositionedRun[]): { logical: string; parts: RunPart[] } {
  let logical = '';
  const parts: RunPart[] = [];
  for (let index = 0; index < runs.length; index++) {
    const run = runs[index];
    const text = run.text || '';
    const previous = runs[index - 1];
    if (previous && logical && text && !/\s$/.test(logical) && !/^\s/.test(text)) {
      const height = Math.max(1, Math.min(previous.height || 12, run.height || 12));
      const sameLine = Math.abs((previous.y || 0) - (run.y || 0)) < height * 0.5;
      const gap = (run.x || 0) - (previous.x || 0) - (previous.width || 0);
      if (!sameLine && /[-‐]$/.test(logical) && /^[a-z]/i.test(text))
        logical = logical.slice(0, -1);
      else if (!sameLine || gap > Math.max(0.5, height * 0.08)) logical += ' ';
    }
    const start = logical.length;
    logical += text;
    parts.push({ index, start, end: logical.length });
  }
  return { logical, parts };
}

/** Ranges over joined text, cut into ranges within each run (`index` names the run). */
export function splitLogicalRanges<T extends TextRange>(
  matches: T[],
  parts: RunPart[],
): (T & { index: number })[] {
  const result: (T & { index: number })[] = [];
  for (const match of matches)
    for (const part of parts) {
      const start = Math.max(match.start, part.start);
      const end = Math.min(match.end, part.end);
      if (end > start)
        result.push({
          ...match,
          index: part.index,
          start: start - part.start,
          end: end - part.start,
        });
    }
  return result;
}
