import {
  CJK,
  graphemes,
  joinLogicalRuns,
  type PositionedRun,
  splitLogicalRanges,
  stemEnglish,
  type TextRange,
  wordSegments,
} from './text';

/** Bionic reading bolds the start of each word so the eye fixates on it: `fixed` a set number
 * of letters, `root` up to where the word's stem ends (Electron's `bionic-reading.mjs`). */
export const BIONIC_READING_MODES = ['off', 'fixed', 'root'] as const;
export type BionicReadingMode = (typeof BIONIC_READING_MODES)[number];
export const BIONIC_FIXED_LENGTH = { min: 1, max: 6, default: 3 } as const;

export interface BionicOptions {
  mode: BionicReadingMode;
  fixedLength: number;
}

/** Options with an unknown mode turned off and the length clamped to 1–6. */
export function normalizeBionicReading(options: Partial<BionicOptions> | undefined): BionicOptions {
  const length = Math.round(Number(options?.fixedLength));
  return {
    mode: BIONIC_READING_MODES.includes(options?.mode as BionicReadingMode)
      ? (options!.mode as BionicReadingMode)
      : 'off',
    fixedLength: Number.isFinite(length)
      ? Math.min(BIONIC_FIXED_LENGTH.max, Math.max(BIONIC_FIXED_LENGTH.min, length))
      : BIONIC_FIXED_LENGTH.default,
  };
}

const LETTER = /\p{L}/u;
const proportional = (n: number) => (n <= 3 ? 1 : n === 4 ? 2 : Math.ceil(n * 0.4));

function rootLength(word: string, letters: number): number {
  if (letters <= 3) return 1;
  if (/^[A-Za-z'’]+$/.test(word)) {
    const lower = word.toLowerCase().replace(/’/g, "'");
    const stem = stemEnglish(lower);
    let common = 0;
    while (common < stem.length && stem[common] === lower[common]) common++;
    if (common >= 2 && common < letters) return common;
  }
  return proportional(letters);
}

/** How many leading characters of one word are bold, or 0. */
export function bionicFixationLength(word: string, options: Partial<BionicOptions>): number {
  const { mode, fixedLength } = normalizeBionicReading(options);
  if (mode === 'off' || !LETTER.test(word)) return 0;
  const letters = graphemes(word).length;
  if (CJK.test(word)) {
    if (letters <= 1) return 0;
    return mode === 'fixed' ? Math.min(fixedLength, letters - 1) : 1;
  }
  if (letters === 1) return 1;
  return mode === 'fixed' ? Math.min(fixedLength, letters - 1) : rootLength(word, letters);
}

/** The bold word starts of `text`, as UTF-16 ranges. */
export function bionicReadingRanges(text: string, options: Partial<BionicOptions>): TextRange[] {
  if (!text || normalizeBionicReading(options).mode === 'off') return [];
  const ranges: TextRange[] = [];
  for (const { segment, index, isWordLike } of wordSegments(text)) {
    if (!isWordLike) continue;
    const count = bionicFixationLength(segment, options);
    if (!count) continue;
    const end = index + graphemes(segment).slice(0, count).join('').length;
    ranges.push({ start: index, end });
  }
  return ranges;
}

/** Bold word starts in each of a page's positioned runs, words split across runs or
 * hyphenated over a line end joined first. */
export function bionicRunRanges(runs: PositionedRun[], options: Partial<BionicOptions>) {
  if (normalizeBionicReading(options).mode === 'off') return [];
  const { logical, parts } = joinLogicalRuns(runs);
  return splitLogicalRanges(bionicReadingRanges(logical, options), parts);
}
