import { Pdf } from 'pdf-native';
import { type LayoutParagraph, pageLayout, paragraphContinuation } from '../backend';

/** A laid-out page as the continuation resolver reads it: its number (1-based), size in PDF
 * points and paragraph boxes. */
export interface FragmentPage {
  number: number;
  width: number;
  height: number;
  blocks: LayoutParagraph[];
}

interface Member {
  page: FragmentPage;
  block: LayoutParagraph;
}

/** Paragraph fragments that read as one paragraph across a page or column break, in reading
 * order, and their joined text. A paragraph that continues nothing is a group of one. */
export interface ContinuationGroup {
  id: string;
  members: { page: number; id: number; text: string }[];
  text: string;
}

const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const listEntry = /^\s*(?:[•●▪◦]|\d+[.)、]\s|[（(]\d+[）)]\s)/u;
const caption = /^\s*(?:fig(?:ure)?\.?|table|图|表)\s*\d/iu;

function validGeometry(block: LayoutParagraph): boolean {
  return (
    [block.x, block.y, block.width, block.height, block.fontSize].every(Number.isFinite) &&
    block.width > 0 &&
    block.height > 0 &&
    block.fontSize > 0
  );
}

function bodyFont(page: FragmentPage): number {
  const weights = new Map<number, number>();
  for (const block of page.blocks) {
    if (!validGeometry(block) || block.bold) continue;
    const size = Math.round(block.fontSize * 2) / 2;
    weights.set(size, (weights.get(size) ?? 0) + (block.text || '').length);
  }
  return [...weights].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;
}

function columns(blocks: LayoutParagraph[]): LayoutParagraph[] {
  const groups: { x: number; right: number; blocks: LayoutParagraph[] }[] = [];
  for (const block of [...blocks].sort((a, b) => a.x - b.x || a.y - b.y)) {
    const group = groups.find((entry) => {
      const overlap = Math.min(entry.right, block.x + block.width) - Math.max(entry.x, block.x);
      return (
        overlap > Math.min(entry.right - entry.x, block.width) * 0.35 ||
        Math.abs(entry.x - block.x) < block.fontSize * 2
      );
    });
    if (group) {
      group.blocks.push(block);
      group.x = Math.min(group.x, block.x);
      group.right = Math.max(group.right, block.x + block.width);
    } else groups.push({ x: block.x, right: block.x + block.width, blocks: [block] });
  }
  return groups
    .sort((a, b) => a.x - b.x)
    .flatMap((group) => group.blocks.sort((a, b) => a.y - b.y || a.x - b.x));
}

/** Electron's `orderedParagraphBlocks`: the page's body paragraphs in reading order, column by
 * column between full-width blocks; running headers, page numbers and small notes left out. */
export function orderedParagraphBlocks(page: FragmentPage): LayoutParagraph[] {
  const size = bodyFont(page);
  const blocks = page.blocks.filter(
    (block) =>
      validGeometry(block) &&
      typeof block.text === 'string' &&
      block.text.trim() &&
      block.y >= page.height * 0.035 &&
      block.y + block.height <= page.height * 0.97 &&
      block.fontSize >= size * 0.9,
  );
  const spanning = blocks
    .filter((block) => block.width > page.width * 0.7)
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const bands: LayoutParagraph[][] = Array.from({ length: spanning.length + 1 }, () => []);
  for (const block of blocks) {
    if (spanning.includes(block)) continue;
    bands[spanning.filter((wide) => wide.y <= block.y).length].push(block);
  }
  return bands.flatMap((band, index) => [
    ...columns(band),
    ...(spanning[index] ? [spanning[index]] : []),
  ]);
}

/** Electron's `paragraphContinuationCandidate`: whether geometry lets `after` continue
 * `before` (the next page, the same column below, or the top of the next column); the
 * classifier decides the rest. */
export function paragraphContinuationCandidate(before: Member, after: Member): boolean {
  const a = before.block;
  const b = after.block;
  if (
    a === b ||
    a.bold ||
    b.bold ||
    !validGeometry(a) ||
    !validGeometry(b) ||
    !a.text?.trim() ||
    !b.text?.trim() ||
    listEntry.test(a.text) ||
    listEntry.test(b.text) ||
    caption.test(a.text) ||
    caption.test(b.text)
  )
    return false;
  if (Math.abs(a.fontSize - b.fontSize) > Math.max(1, a.fontSize * 0.12)) return false;
  if (a.textAlign !== b.textAlign) return false;
  if (before.page.number !== after.page.number) return after.page.number === before.page.number + 1;
  const overlap = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const sameColumn =
    overlap > Math.min(a.width, b.width) * 0.35 || Math.abs(a.x - b.x) < a.fontSize * 2;
  if (sameColumn) {
    const gap = b.y - a.y - a.height;
    return gap >= -2 && gap <= a.fontSize * 12;
  }
  return b.x >= a.x + a.width - a.fontSize && b.y <= a.y;
}

/** Electron's `combineParagraphText`: joins fragments, closing a wrap hyphen and adding no space
 * between CJK characters. */
export function combineParagraphText(texts: string[]): string {
  let result = '';
  for (const value of texts) {
    const next = String(value || '').trim();
    if (!next) continue;
    if (!result) {
      result = next;
      continue;
    }
    if (/\p{Letter}[-\u00ad]$/u.test(result) && /^\p{Letter}/u.test(next))
      result = result.slice(0, -1) + next;
    else result += cjk.test(result.at(-1) ?? '') && cjk.test(next[0]) ? next : ' ' + next;
  }
  return result;
}

/** Where a word may end in `text`: `Intl.Segmenter`'s word boundaries, or, where the runtime has
 * none, after each run of spaces and after each CJK character. */
function wordBoundaries(text: string): number[] {
  const Segmenter = (
    Intl as unknown as {
      Segmenter?: new (
        locale: undefined,
        options: { granularity: 'word' },
      ) => { segment(text: string): Iterable<{ index: number; segment: string }> };
    }
  ).Segmenter;
  if (Segmenter)
    return [
      0,
      ...[...new Segmenter(undefined, { granularity: 'word' }).segment(text)].map(
        (part) => part.index + part.segment.length,
      ),
    ];
  const positions = [0];
  for (const match of text.matchAll(/\s+|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}/gu))
    positions.push((match.index ?? 0) + match[0].length);
  positions.push(text.length);
  return positions;
}

/** Electron's `splitParagraphTranslation`: cuts the group's translation at word boundaries into
 * one part per fragment, in proportion to the fragments' lengths. */
export function splitParagraphTranslation(text: string, fragments: string[]): string[] {
  if (fragments.length <= 1) return [text];
  const positions = wordBoundaries(text);
  const weights = fragments.map((fragment) => Math.max(1, Array.from(fragment.trim()).length));
  const total = weights.reduce((a, b) => a + b, 0);
  let consumed = 0;
  let start = 0;
  return fragments.map((_fragment, index) => {
    consumed += weights[index];
    let end = text.length;
    if (index < fragments.length - 1) {
      const desired = (text.length * consumed) / total;
      end = positions
        .filter((position) => position >= start)
        .reduce(
          (best, position) =>
            Math.abs(position - desired) < Math.abs(best - desired) ? position : best,
          start,
        );
    }
    const part = text.slice(start, end);
    start = end;
    return part;
  });
}

const sizes = new Map<string, Promise<{ width: number; height: number }[]>>();
const layouts = new Map<string, Promise<FragmentPage | null>>();
const decisions = new Map<string, Promise<boolean>>();
const waiting: (() => void)[] = [];
let active = 0;

function pageSizes(docId: string) {
  let entry = sizes.get(docId);
  if (!entry) {
    entry = Pdf.open(docId).then((info) => info.pages);
    sizes.set(docId, entry);
    entry.catch(() => sizes.delete(docId));
  }
  return entry;
}

/** Remembers a page's layout that the scheduler fetched, so a neighbour's resolver reuses it. */
export function rememberLayout(
  docId: string,
  documentId: string,
  index: number,
  blocks: LayoutParagraph[],
): void {
  layouts.set(
    `${documentId}:${index}`,
    pageSizes(docId).then((pages) =>
      pages[index] ? { number: index + 1, ...pages[index], blocks } : null,
    ),
  );
}

function layoutOf(docId: string, documentId: string, index: number) {
  const key = `${documentId}:${index}`;
  let entry = layouts.get(key);
  if (!entry) {
    entry = pageSizes(docId).then(async (pages) => {
      const size = pages[index];
      if (!size) return null;
      const blocks = await pageLayout(documentId, index + 1, size.height);
      return { number: index + 1, ...size, blocks };
    });
    layouts.set(key, entry);
    entry.catch(() => layouts.delete(key));
  }
  return entry.catch(() => null);
}

async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (active >= 4) await new Promise<void>((resolve) => waiting.push(resolve));
  active++;
  try {
    return await task();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

function combines(left: Member, right: Member, token: string): Promise<boolean> {
  if (!paragraphContinuationCandidate(left, right)) return Promise.resolve(false);
  const before = left.block.text;
  const after = right.block.text;
  if (Array.from(before).length > 6000 || Array.from(after).length > 6000)
    return Promise.resolve(false);
  const key = JSON.stringify([token, left.page.number, before, right.page.number, after]);
  let decision = decisions.get(key);
  if (!decision) {
    decision = limited(() => paragraphContinuation(before, after, token));
    decisions.set(key, decision);
    if (decisions.size > 512) decisions.delete(decisions.keys().next().value as string);
  }
  return decision;
}

async function neighbor(
  docId: string,
  documentId: string,
  member: Member,
  direction: 1 | -1,
): Promise<Member | null> {
  const ordered = orderedParagraphBlocks(member.page);
  const index = ordered.indexOf(member.block);
  if (index < 0) return null;
  const adjacent = ordered[index + direction];
  if (adjacent) return { page: member.page, block: adjacent };
  const page = await layoutOf(docId, documentId, member.page.number - 1 + direction);
  if (!page) return null;
  const candidates = orderedParagraphBlocks(page);
  const block = direction < 0 ? candidates.at(-1) : candidates[0];
  return block ? { page, block } : null;
}

const sameBlock = (a: Member, b: Member) =>
  a.page.number === b.page.number && a.block.id === b.block.id;

/** Electron's continuation resolver: the group paragraph `id` of page `index` belongs to, found
 * by walking back to its first fragment and then forward, asking the classifier about each
 * geometric candidate (at most sixteen fragments, 20 000 characters). Resolving from any member
 * gives the same group. */
export async function continuationGroup(
  docId: string,
  documentId: string,
  index: number,
  id: number,
  token: string,
): Promise<ContinuationGroup> {
  const page = await layoutOf(docId, documentId, index);
  const block = page?.blocks.find((entry) => entry.id === id);
  const single = (): ContinuationGroup => ({
    id: `${index + 1}:${id}`,
    members: [{ page: index + 1, id, text: block?.text ?? '' }],
    text: block?.text ?? '',
  });
  if (!page || !block) return single();
  const left: Member[] = [{ page, block }];
  for (;;) {
    const before = await neighbor(docId, documentId, left[0], -1);
    if (!before || left.some((member) => sameBlock(member, before))) break;
    if (!(await combines(before, left[0], token))) break;
    left.unshift(before);
    if (left.length > 16) return single();
  }
  const members = [left[0]];
  for (;;) {
    const after = await neighbor(docId, documentId, members[members.length - 1], 1);
    if (!after || members.some((member) => sameBlock(member, after))) break;
    if (!(await combines(members[members.length - 1], after, token))) break;
    members.push(after);
    if (members.length > 16) return single();
  }
  const text = combineParagraphText(members.map((member) => member.block.text));
  if (text.length > 20000) return single();
  return {
    id: `${members[0].page.number}:${members[0].block.id}`,
    members: members.map((member) => ({
      page: member.page.number,
      id: member.block.id,
      text: member.block.text,
    })),
    text,
  };
}
