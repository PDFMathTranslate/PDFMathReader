import type { PageText } from 'pdf-native';
import { bionicRunRanges, type BionicOptions } from './bionic';
import {
  type Box,
  type InformationGroups,
  informationRunRanges,
  mergeInformationRects,
} from './emphasis';
import { tfidfRunRanges } from './tfidf';
import { joinLogicalRuns, type PositionedRun, splitLogicalRanges } from './text';
import { isTopicSentence } from './topicClassifier';
import { topicEligible, topicSentenceLength } from './topic';

/** Electron's glyph stroke: `lineWidth = fontSize × 0.035 × strength`. The ink here grows by
 * that whole width on each side: half of it added to PDFKit's anti-aliased bitmap does not
 * show at reading sizes, where pdf.js's stroke visibly does. */
export const STROKE_PER_EM = 0.035;

/** A line of a page's text as a positioned run, and where its characters start in the page's
 * text. */
export interface PageRun extends PositionedRun {
  start: number;
}

/** The page's lines as runs, in PDFKit's text order. */
export function pageRuns(page: PageText): PageRun[] {
  return page.lines.map((line) => ({
    text: page.text.slice(line.start, line.end),
    start: line.start,
    x: line.x,
    y: line.y,
    width: line.w,
    height: line.h,
  }));
}

/** The box around the inked characters `start..end` of the page's text, or null. */
export function charactersBox(page: PageText, start: number, end: number): Box | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (let at = start; at < end; at++) {
    const [x, y, w, h] = page.glyphs.slice(at * 4, at * 4 + 4);
    if (!(w > 0 && h > 0)) continue;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  return right > left ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** Whether line `next` starts a new paragraph after `previous` (the geometric rules of
 * Electron's `paragraphBreak` for runs no paragraph box claims). */
function paragraphBreak(previous: PageRun, next: PageRun, firstX: number, count: number): boolean {
  const size = Math.max(previous.height ?? 1, next.height ?? 1, 1);
  const gap = (next.y ?? 0) - ((previous.y ?? 0) + (previous.height ?? 0));
  if (gap < -Math.max(2, size * 0.45)) return true;
  if (gap > Math.max(3, size * 0.9)) return true;
  if (Math.abs((previous.height ?? 0) - (next.height ?? 0)) > Math.max(1.5, size * 0.2))
    return true;
  const xJump = Math.abs((next.x ?? 0) - (previous.x ?? 0));
  if (count === 1 && (previous.x ?? 0) > (next.x ?? 0) && xJump <= size * 3) return false;
  if (xJump > Math.max(3, size * 1.35)) return true;
  const indent = Math.abs((next.x ?? 0) - firstX);
  return indent > Math.max(3, size * 1.35) && xJump > Math.max(2, size * 0.5);
}

/** The page's lines grouped into paragraphs, as lists of run indices. */
export function paragraphGroups(runs: PageRun[]): number[][] {
  const groups: number[][] = [];
  let firstX = 0;
  runs.forEach((run, index) => {
    const group = groups[groups.length - 1];
    if (group && !paragraphBreak(runs[group[group.length - 1]], run, firstX, group.length))
      group.push(index);
    else {
      groups.push([index]);
      firstX = run.x ?? 0;
    }
  });
  return groups;
}

/** A glyph box to embolden on the page image, in page points, with its stroke strength. */
export interface BoldBox extends Box {
  strength: number;
}

/** What the reading aids draw over an original page: topic-sentence washes, keyword
 * underlines (boxes of the words; the layer draws their bottom 8 %), and glyphs to embolden. */
export interface PageEmphasis {
  washes: Box[];
  underlines: Box[];
  bold: BoldBox[];
}

export interface PageEmphasisOptions {
  topicSentences: boolean;
  information: InformationGroups | null;
  bionic: BionicOptions | null;
  tfidf: Map<string, number> | null;
}

function rangeBoxes(
  page: PageText,
  runs: PageRun[],
  ranges: { index: number; start: number; end: number }[],
): Box[] {
  return ranges.flatMap((range) => {
    const run = runs[range.index];
    const box = charactersBox(page, run.start + range.start, run.start + range.end);
    return box ? [box] : [];
  });
}

/** The reading aids' marks on one original page. */
export function pageEmphasis(page: PageText, options: PageEmphasisOptions): PageEmphasis {
  const runs = pageRuns(page);
  const washes: Box[] = [];
  if (options.topicSentences) {
    const groups = paragraphGroups(runs);
    groups.forEach((indices, order) => {
      const lines = indices.map((index) => runs[index]);
      const { logical, parts } = joinLogicalRuns(lines);
      if (order === 0 && /^\p{Ll}/u.test(logical.trimStart())) return;
      if (!topicEligible(logical)) return;
      const end = topicSentenceLength(logical);
      if (!end || !isTopicSentence(logical, logical.slice(0, end))) return;
      const ranges = splitLogicalRanges([{ start: 0, end }], parts).map((range) => ({
        ...range,
        index: indices[range.index],
      }));
      washes.push(...rangeBoxes(page, runs, ranges));
    });
  }
  const underlines = options.information
    ? rangeBoxes(page, runs, informationRunRanges(runs, options.information))
    : [];
  const strengths = new Map<string, BoldBox>();
  const embolden = (ranges: { index: number; start: number; end: number; strength?: number }[]) => {
    for (const range of ranges) {
      const run = runs[range.index];
      for (let at = run.start + range.start; at < run.start + range.end; at++) {
        if (!/\p{L}/u.test(page.text[at])) continue;
        const box = charactersBox(page, at, at + 1);
        if (!box) continue;
        const key = `${at}`;
        const strength = range.strength ?? 1;
        if ((strengths.get(key)?.strength ?? 0) < strength)
          strengths.set(key, { ...box, strength });
      }
    }
  };
  if (options.bionic) embolden(bionicRunRanges(runs, options.bionic));
  if (options.tfidf?.size) embolden(tfidfRunRanges(runs, options.tfidf));
  return {
    washes: mergeInformationRects(washes),
    underlines: mergeInformationRects(underlines),
    bold: [...strengths.values()],
  };
}

/** The boxes `Pdf.renderGlyphEmphasis` takes for a page `widthPt` by `heightPt`: fractions of
 * the page, and the ink's growth (`STROKE_PER_EM` of the glyph's height) as a fraction of its
 * width. */
export function emphasisBoxes(bold: BoldBox[], widthPt: number, heightPt: number): number[] {
  return bold.flatMap((box) => [
    box.x / widthPt,
    box.y / heightPt,
    box.width / widthPt,
    box.height / heightPt,
    (box.height * STROKE_PER_EM * box.strength) / widthPt,
  ]);
}
