import { pageColor } from '../reader/PageView';
import { colors } from '../shell/theme';
import { registerParagraphDecorator, type TextRun } from '../translation/decorators';
import { bionicReadingRanges } from './bionic';
import { importantInformationRanges } from './emphasis';
import { bionicOptions, informationGroups, readingAids } from './preferences';
import type { TextRange } from './text';
import { isTopicSentence } from './topicClassifier';
import { topicEligible, topicSentenceLength } from './topic';

/** Electron's `.bionic-fixation { font-weight: bolder }` over regular text. */
export const BIONIC_WEIGHT = 700;

/** `color` (a `#rrggbb`) at `alpha`, as Electron's `color-mix(in srgb, color N%, transparent)`. */
export function withAlpha(color: string, alpha: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return color;
  const [red, green, blue] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${red},${green},${blue},${alpha})`;
}

/** The topic sentence's wash: the accent at 10 % (`.topic-sentence-text`). */
export const topicWash = () => pageColor(withAlpha(colors.accent, 0.1));
/** An information keyword's underline: the accent at 65 % (`.information-keyword`). */
export const keywordLine = () => pageColor(withAlpha(colors.accent, 0.65));

/** `runs` cut at the ranges' ends, the parts inside a range restyled by `style`. */
export function styleRanges(
  runs: TextRun[],
  ranges: TextRange[],
  style: (run: TextRun) => Partial<TextRun>,
): TextRun[] {
  if (!ranges.length) return runs;
  const result: TextRun[] = [];
  let offset = 0;
  for (const run of runs) {
    const start = offset;
    const end = offset + run.text.length;
    offset = end;
    const cuts = [
      ...new Set([
        start,
        end,
        ...ranges.flatMap((range) => [range.start, range.end]).filter((n) => n > start && n < end),
      ]),
    ].sort((a, b) => a - b);
    for (let index = 0; index < cuts.length - 1; index++) {
      const from = cuts[index];
      const part = { ...run, text: run.text.slice(from - start, cuts[index + 1] - start) };
      const inside = ranges.some((range) => from >= range.start && from < range.end);
      result.push(inside ? { ...part, ...style(part) } : part);
    }
  }
  return result;
}

/** The reading aids on one paragraph's runs: the topic sentence washed, information keywords
 * underlined, and, when bionic reading is not for original pages only, word starts bold. A
 * paragraph that goes on from the page before, or a small numbered note (smaller than 90 % of
 * the page's body size), has no topic sentence. */
export function decorateReadingAids(
  runs: TextRun[],
  context: { original: string; fontSizePt?: number; bodyFontSizePt?: number },
): TextRun[] {
  const aids = readingAids();
  const text = runs.map((run) => run.text).join('');
  let result = runs;
  if (
    aids.emphasizeTopicSentences &&
    topicEligible(context.original, context.fontSizePt, context.bodyFontSizePt)
  ) {
    const end = topicSentenceLength(text);
    if (end && isTopicSentence(text, text.slice(0, end)))
      result = styleRanges(result, [{ start: 0, end }], () => ({ backgroundColor: topicWash() }));
  }
  const groups = informationGroups();
  if (groups)
    result = styleRanges(result, importantInformationRanges(text, groups), () => ({
      textDecorationLine: 'underline',
      textDecorationColor: keywordLine(),
    }));
  if (!aids.bionicOriginalOnly)
    result = styleRanges(result, bionicReadingRanges(text, bionicOptions()), (run) => ({
      fontWeight: Math.max(run.fontWeight ?? 0, BIONIC_WEIGHT),
    }));
  return result;
}

registerParagraphDecorator(decorateReadingAids);
