import type { TocLine } from './toc';
import { topicSentenceLength } from './topic';

/** Outline topic sentences: under each contents entry, the first sentence of each long body
 * paragraph of its section (Electron's `outline-topic-sentences.mjs`). */

const TERMINAL = /[.!?。！？…]["'”’)\]]*$/u;
const normalize = (text: string) => (text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

function appendLine(text: string, line: string): string {
  if (!text) return line;
  if (/[\p{L}\p{N}]-$/u.test(text) && /^\p{Ll}/u.test(line))
    return (/\p{Ll}-$/u.test(text) ? text.slice(0, -1) : text) + line;
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u.test(text)) return text + line;
  return text + ' ' + line;
}

function headingMatches(line: TocLine, title: string): boolean {
  const text = normalize(line.text);
  if (text.length < 3 || title.length < 3) return false;
  return text === title || (text.length >= 8 && title.startsWith(text)) || text.startsWith(title);
}

/** An outline entry, its page one-based. */
export interface OutlineAnchor {
  id: string;
  title: string;
  page: number;
}

/** The line indices of the outline headings printed on one page, in outline order. */
export function locateHeadings(lines: TocLine[], items: OutlineAnchor[]): Map<string, number> {
  const found = new Map<string, number>();
  let from = 0;
  for (const item of items) {
    const title = normalize(item.title);
    const index = lines.findIndex((line, i) => i >= from && headingMatches(line, title));
    if (index < 0) continue;
    found.set(item.id, index);
    from = index + 1;
  }
  return found;
}

function linePitch(lines: TocLine[]): number {
  const counts = new Map<number, number>();
  for (let index = 1; index < lines.length; index++) {
    const [a, b] = [lines[index - 1], lines[index]];
    const step = (b.y - a.y) / Math.max(a.size, 1);
    if (Math.abs(a.size - b.size) > 0.5 || step < 0.9 || step > 3) continue;
    const key = Math.round(step * 10) / 10;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] || 1.2;
}

/** The body paragraphs of one page's lines, `skip` (heading lines) breaking them. */
export function pageParagraphs(
  lines: TocLine[],
  skip: ReadonlySet<number> = new Set(),
): { line: number; text: string }[] {
  const paragraphs: { line: number; text: string }[] = [];
  const pitch = linePitch(lines);
  let current: { line: number; text: string; right: number; last?: TocLine } | null = null;
  const close = () => {
    if (current?.text) paragraphs.push({ line: current.line, text: current.text });
    current = null;
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (skip.has(index)) {
      close();
      continue;
    }
    const open = current as { line: number; text: string; right: number; last?: TocLine } | null;
    const previous = open?.last;
    if (open && previous) {
      const size = Math.max(previous.size, line.size, 1);
      const gap = line.y - previous.y;
      const ended = TERMINAL.test(previous.text);
      const broken =
        Math.abs(previous.size - line.size) > size * 0.15 ||
        gap > size * (pitch + 0.45) ||
        (gap <= 0 && ended) ||
        (gap > 0 && line.x > previous.x + size * 0.8) ||
        (ended && previous.right < open.right - size * 3);
      if (broken) close();
    }
    const target = (current ??= { line: index, text: '', right: line.right });
    target.text = appendLine(target.text, line.text);
    target.right = Math.max(target.right, line.right);
    target.last = line;
  }
  close();
  return paragraphs;
}

/** One topic sentence listed under a contents entry. */
export interface OutlineTopicSentence {
  id: string;
  /** One-based page number. */
  page: number;
  sentence: string;
  paragraph: string;
}

/** The first sentence of each long body paragraph, under the deepest outline entry before it
 * in reading order. `pageLines` maps one-based page numbers to their lines. */
export function outlineTopicSentences(
  outline: OutlineAnchor[],
  pageLines: ReadonlyMap<number, TocLine[]>,
): Map<string, OutlineTopicSentence[]> {
  const result = new Map<string, OutlineTopicSentence[]>();
  if (!outline.length) return result;
  const byPage = new Map<number, OutlineAnchor[]>();
  for (const item of outline) byPage.set(item.page, [...(byPage.get(item.page) || []), item]);
  const anchors: { id: string; page: number; line: number; order: number }[] = [];
  const located = new Map<number, Map<string, number>>();
  for (const [page, items] of byPage) {
    const lines = pageLines.get(page);
    const found = lines ? locateHeadings(lines, items) : new Map<string, number>();
    located.set(page, found);
    let lastLine = -1;
    for (const item of items) {
      lastLine = found.get(item.id) ?? lastLine;
      anchors.push({ id: item.id, page, line: lastLine, order: anchors.length });
    }
  }
  anchors.sort((a, b) => a.page - b.page || a.line - b.line || a.order - b.order);
  let next = 0;
  let owner: string | null = null;
  for (const page of [...pageLines.keys()].sort((a, b) => a - b)) {
    const lines = pageLines.get(page)!;
    const headings = new Set(located.get(page)?.values() || []);
    for (const paragraph of pageParagraphs(lines, headings)) {
      while (
        next < anchors.length &&
        (anchors[next].page < page ||
          (anchors[next].page === page && anchors[next].line < paragraph.line))
      )
        owner = anchors[next++].id;
      if (owner === null) continue;
      const end = topicSentenceLength(paragraph.text);
      if (!end) continue;
      const sentences = result.get(owner) || [];
      sentences.push({
        id: `${owner}#${page}:${paragraph.line}`,
        page,
        sentence: paragraph.text.slice(0, end),
        paragraph: paragraph.text,
      });
      result.set(owner, sentences);
    }
  }
  return result;
}
