/** Rule-based table-of-contents generation from positioned text, as Electron's
 * `toc-generator.mjs`. No model, no OCR: (1) parse a printed contents page ("Title ..... 12")
 * and map printed page numbers to physical pages; (2) otherwise infer headings from font
 * sizes, numbering and vertical spacing. Pages are numbered from 1 here, as in Electron. */

const MAX_TOC_SCAN_PAGES = 40;
const OFFSET_SCAN_PAGES = 100;
const MIN_ENTRIES = 3;
const DOT = '.·•‧…⋯';
const PAGE_NUMBER = /^(?:\d{1,4}|[ivxlc]{1,7})$/i;
const LEADER_LINE = new RegExp(
  `^(.*?\\S)\\s*(?:(?:\\.\\s*){3,}|(?:[${DOT}]\\s*)+)(\\d{1,4}|[ivxlc]{1,7})$`,
  'i',
);
const TRAILING_LEADER = new RegExp(`(?:[${DOT}]\\s*){2,}$`);
const TOC_HEADING =
  /^(?:[ivxlc\d]{1,6}\s+)?(?:table\s+of\s+contents|contents|目\s*录|目\s*次|inhalt(?:sverzeichnis)?|sommaire|table\s+des\s+mati[eè]res|[ií]ndice|contenido|inhaltsübersicht|목차)(?:\s+[ivxlc\d]{1,6})?$/i;
const CONNECTOR = /(?:[:,;–—-]|\b(?:and|or|of|the|for|in|on|to|a|an|with|from|at|by|as|via))$/i;
const LIST_HEADING =
  /^(?:list\s+of\s+(?:figures|tables|illustrations)|图表目录|图目录|表目录|圖目錄|表目錄)/i;
const CAPTION =
  /^(?:fig(?:ure)?\.?|table|algorithm|listing|图|表|圖)\s*[\dA-Z一二三四五六七八九十]/i;

/** A piece of text at one place on a page, y growing downwards. */
export interface TocItem {
  text: string;
  x: number;
  y: number;
  size: number;
  width?: number;
  bold?: boolean;
}

/** One line of a page in reading order. */
export interface TocLine {
  page: number;
  pageWidth: number;
  pageHeight: number;
  text: string;
  /** The title before a right-aligned page number, and that number. */
  body: string | null;
  printed: string | null;
  x: number;
  right: number;
  y: number;
  size: number;
  bold: boolean;
  chars: number;
}

/** An entry of a generated contents list. `id` is hierarchical ("0", "0.1"). */
export interface TocEntry {
  id: string;
  title: string;
  depth: number;
  /** One-based page number. */
  page: number;
  source: TocSource;
}

export type TocSource = 'toc-page' | 'heuristic';

export type TocPhase = 'toc-page' | 'headings';

export class TocAbortError extends Error {
  constructor() {
    super('Contents generation was cancelled.');
    this.name = 'AbortError';
  }
}

const clean = (value: unknown) =>
  String(value ?? '')
    .replaceAll('\u0000', '')
    .replace(/\s+/g, ' ')
    .trim();
const isRoman = (value: string) => /^[ivxlc]+$/i.test(value);
const letters = (value: string) => (value.match(/[\p{L}\p{N}]/gu) || []).length;
const last = <T>(list: T[]): T | undefined => list[list.length - 1];

/** Items of a two-column page as [full-width above, left, right, full-width below]; one group
 * otherwise. A gutter is a vertical band no item crosses. */
function splitColumns(items: TocItem[], width: number): TocItem[][] {
  if (!width || items.length < 20) return [items];
  const lower = width / 2 - 8;
  const upper = width / 2 + 8;
  const left: TocItem[] = [];
  const right: TocItem[] = [];
  const across: TocItem[] = [];
  for (const item of items) {
    const end = item.x + (item.width || 0);
    if (item.x >= lower) right.push(item);
    else if (end <= upper) left.push(item);
    else across.push(item);
  }
  const size = (group: TocItem[]) => group.reduce((sum, item) => sum + item.text.length, 0);
  const share = (group: TocItem[]) => size(group) / size(items);
  if (share(across) > 0.1 || share(left) < 0.25 || share(right) < 0.25) return [items];
  const top = Math.min(...[...left, ...right].map((item) => item.y));
  return [
    across.filter((item) => item.y < top),
    left,
    right,
    across.filter((item) => item.y >= top),
  ];
}

/** Positioned items grouped into reading-order lines (columns first). */
export function buildLines(
  items: TocItem[],
  { number = 1, width = 0, height = 0 }: { number?: number; width?: number; height?: number } = {},
): TocLine[] {
  const usable = items.filter((item) => item && typeof item.text === 'string' && item.text.trim());
  return splitColumns(usable, width).flatMap((group) => rowLines(group, number, width, height));
}

function rowLines(items: TocItem[], number: number, width: number, height: number): TocLine[] {
  const rows: { y: number; size: number; weight: number; items: TocItem[] }[] = [];
  for (const item of [...items].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = last(rows);
    const tolerance = 0.45 * Math.min(item.size, row?.size || item.size);
    if (row && Math.abs(item.y - row.y) <= tolerance) {
      row.items.push(item);
      if (item.text.length > row.weight) {
        row.weight = item.text.length;
        row.size = item.size;
      }
    } else rows.push({ y: item.y, size: item.size, weight: item.text.length, items: [item] });
  }
  return rows.map((row) => {
    const parts = row.items.sort((a, b) => a.x - b.x);
    let text = '';
    let end: number | null = null;
    for (const part of parts) {
      if (end !== null && part.x - end > 0.15 * row.size && !/\s$/.test(text)) text += ' ';
      text += part.text;
      end = part.x + (part.width || 0);
    }
    let body: string | null = null;
    let printed: string | null = null;
    const final = parts[parts.length - 1];
    const before = parts[parts.length - 2];
    if (
      before &&
      PAGE_NUMBER.test(final.text.trim()) &&
      final.x - (before.x + (before.width || 0)) >= 2.5 * row.size
    ) {
      printed = final.text.trim();
      body = clean(
        parts
          .slice(0, -1)
          .map((part) => part.text)
          .join(' '),
      );
    }
    return {
      page: number,
      pageWidth: width,
      pageHeight: height,
      text: clean(text),
      body,
      printed,
      x: parts[0].x,
      right: Math.max(...parts.map((part) => part.x + (part.width || 0))),
      y: row.y,
      size: row.size,
      bold: parts.every((part) => part.bold === true),
      chars: parts.reduce((sum, part) => sum + part.text.length, 0),
    };
  });
}

/** The depth the title's own numbering implies ("2.3 …" is 1), or null. */
export function numberingDepth(title: string): number | null {
  if (/^第\s*[\d一二三四五六七八九十百零〇]+\s*[章部篇]/.test(title)) return 0;
  if (/^第\s*[\d一二三四五六七八九十百零〇]+\s*节/.test(title)) return 1;
  if (/^(?:chapter|part|appendix|book)\b/i.test(title)) return 0;
  const match = /^(\d{1,2}(?:\.\d{1,2}){0,4})\.?(?=\s|[)、:：])/.exec(title);
  return match ? match[1].split('.').length - 1 : null;
}

/** A title compared without its numbering and punctuation. */
export function titleKey(title: string): string {
  return clean(title)
    .toLowerCase()
    .replace(/^第\s*[\d一二三四五六七八九十百零〇]+\s*[章节部篇]/, '')
    .replace(/^(?:chapter|part|appendix|section)\s+[\divxlc]+\b/, '')
    .replace(/^\d{1,2}(?:\.\d{1,2}){0,4}\.?\s/, '')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function keysMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 6 && short.length / long.length >= 0.7 && long.includes(short);
}

interface PrintedEntry {
  title: string;
  printed: number | null;
  x: number;
  line: TocLine;
  depth?: number;
}

function tocEntry(line: TocLine): PrintedEntry | null {
  let title: string;
  let printed: string;
  if (line.printed && line.body) {
    title = line.body;
    printed = line.printed;
  } else {
    const match = LEADER_LINE.exec(line.text);
    if (!match) return null;
    title = match[1];
    printed = match[2];
  }
  title = clean(title.replace(TRAILING_LEADER, ''));
  if (!letters(title)) return null;
  return { title, printed: isRoman(printed) ? null : Number(printed), x: line.x, line };
}

function indentDepths(entries: PrintedEntry[]): number[] {
  const starts = [...new Set(entries.map((entry) => Math.round(entry.x)))].sort((a, b) => a - b);
  const clusters: number[] = [];
  for (const start of starts)
    if (!clusters.length || start - clusters[clusters.length - 1] > 4) clusters.push(start);
  const byIndent = (entry: PrintedEntry) => {
    let index = 0;
    clusters.forEach((start, position) => {
      if (entry.x >= start - 4) index = position;
    });
    return index;
  };
  if (clusters.length > 1) return entries.map((entry) => Math.min(byIndent(entry), 3));
  return entries.map((entry) => numberingDepth(entry.title) ?? 0);
}

function parseTocPages(pageLines: TocLine[][]): PrintedEntry[] {
  const entries: PrintedEntry[] = [];
  let pending: TocLine[] = [];
  for (const lines of pageLines) {
    for (const line of lines) {
      if (TOC_HEADING.test(line.text) || /^\d{1,4}$/.test(line.text)) {
        pending = [];
        continue;
      }
      if (LIST_HEADING.test(line.text)) return entries;
      const entry = tocEntry(line);
      if (!entry) {
        if (letters(line.text) >= 3 && line.text.length <= 100 && !CAPTION.test(line.text)) {
          const previous = last(pending);
          if (previous && line.y - previous.y > 2.2 * line.size) pending = [];
          pending = [...pending, line].slice(-3);
        } else pending = [];
        continue;
      }
      const chain = [...pending, entry.line];
      let first = chain.length - 1;
      for (let i = chain.length - 1; i > 0; i--) {
        const [above, below] = [chain[i - 1], chain[i]];
        const adjacent = below.y - above.y <= 2.2 * below.size;
        if (adjacent && (below.x > above.x + 2 || CONNECTOR.test(above.text))) first = i - 1;
        else break;
      }
      if (first < chain.length - 1) {
        const head = chain.slice(first, -1).map((above) => above.text);
        entry.title = clean(`${head.join(' ')} ${entry.title}`);
        entry.x = chain[first].x;
      }
      pending = [];
      entries.push(entry);
    }
  }
  return entries;
}

type PageReader = (number: number) => Promise<TocLine[]>;

async function findTocPages(
  numPages: number,
  page: PageReader,
  report: (done: number) => void,
): Promise<number[]> {
  const limit = Math.min(numPages, MAX_TOC_SCAN_PAGES);
  const found: number[] = [];
  for (let number = 1; number <= limit; number++) {
    const lines = await page(number);
    report(number);
    const entries = lines.map(tocEntry).filter(Boolean);
    const head = lines.slice(0, 6);
    const listing = head.some((line) => LIST_HEADING.test(line.text));
    const titled = head.some((line) => TOC_HEADING.test(line.text));
    const isToc = !listing && (entries.length >= 6 || (titled && entries.length >= 3));
    const continues = found.length > 0 && !listing && entries.length >= 2;
    if (isToc || continues) found.push(number);
    else if (found.length) break;
  }
  return found;
}

async function tocFromPrintedPages(
  numPages: number,
  page: PageReader,
  report: (done: number) => void,
): Promise<(PrintedEntry & { page: number })[]> {
  const tocPages = await findTocPages(numPages, page, report);
  if (!tocPages.length) return [];
  const entries = parseTocPages(await Promise.all(tocPages.map((number) => page(number))));
  if (entries.length < MIN_ENTRIES) return [];
  const depths = indentDepths(entries);
  entries.forEach((entry, index) => (entry.depth = depths[index]));
  const probes = entries
    .filter((entry) => Number.isInteger(entry.printed))
    .slice(0, 20)
    .map((entry) => ({ printed: entry.printed as number, key: titleKey(entry.title) }))
    .filter((probe) => probe.key.length >= 3);
  const tocEnd = tocPages[tocPages.length - 1];
  const votes = new Map<number, number>();
  const leading = () => {
    const ranked = [...votes].sort((a, b) => b[1] - a[1]);
    return { offset: ranked[0]?.[0], count: ranked[0]?.[1] || 0, next: ranked[1]?.[1] || 0 };
  };
  for (
    let number = tocEnd + 1;
    number <= Math.min(numPages, tocEnd + OFFSET_SCAN_PAGES);
    number++
  ) {
    const keys = (await page(number)).map((line) => titleKey(line.text));
    report(number);
    for (const probe of probes)
      if (keys.some((key) => keysMatch(key, probe.key))) {
        const offset = number - probe.printed;
        votes.set(offset, (votes.get(offset) || 0) + 1);
      }
    const top = leading();
    if (top.count >= 3 && top.count >= top.next + 2) break;
  }
  const top = leading();
  if (top.count < Math.min(2, probes.length) || top.count === 0 || top.count <= top.next) return [];
  const mapped = entries
    .filter((entry) => Number.isInteger(entry.printed))
    .map((entry) => ({ ...entry, page: (entry.printed as number) + (top.offset as number) }))
    .filter((entry) => entry.page >= 1 && entry.page <= numPages);
  return mapped.length >= MIN_ENTRIES ? mapped : [];
}

const bucket = (size: number) => Math.round(size * 2) / 2;

function bodySize(pages: TocLine[][]): number {
  const weight = new Map<number, number>();
  for (const lines of pages)
    for (const line of lines)
      weight.set(bucket(line.size), (weight.get(bucket(line.size)) || 0) + line.chars);
  return [...weight].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
}

const runningKey = (line: TocLine) => line.text.toLowerCase().replace(/[^\p{L}]+/gu, '');
const inMargin = (line: TocLine) =>
  line.pageHeight > 0 && (line.y < line.pageHeight * 0.15 || line.y > line.pageHeight * 0.88);

function runningText(pages: TocLine[][]): (line: TocLine) => boolean {
  const seen = new Map<string, number>();
  for (const lines of pages)
    for (const key of new Set(lines.filter(inMargin).map(runningKey)))
      seen.set(key, (seen.get(key) || 0) + 1);
  const threshold = Math.max(3, Math.ceil(pages.length * 0.25));
  return (line) => inMargin(line) && (seen.get(runningKey(line)) || 0) >= threshold;
}

interface Heading {
  line: TocLine;
  text: string;
  numbered: boolean;
  depth: number | null;
  size: number;
  tail: number;
}

function headingsFromFonts(pages: TocLine[][]): { title: string; page: number; depth: number }[] {
  const body = bodySize(pages);
  if (!body) return [];
  const repeated = runningText(pages);
  const candidates: Omit<Heading, 'tail'>[] = [];
  for (const lines of pages) {
    let previous: TocLine | null = null;
    for (const line of lines) {
      const gap = previous ? line.y - previous.y : Infinity;
      previous = line;
      const text = line.text;
      const words = text.split(/\s+/).length;
      const numbered = numberingDepth(text) !== null;
      const larger = line.size >= body * 1.12;
      const spaced = gap >= (numbered ? 1.6 : 1.8) * line.size;
      const styled = line.bold && line.size >= body * 0.95;
      if (!larger && !((numbered || styled) && spaced && line.size >= body * 0.95)) continue;
      if (text.length < 2 || text.length > 120 || words > 16 || letters(text) < 2) continue;
      if (/^[\d\s.,:;()[\]-]+$/.test(text) || CAPTION.test(text)) continue;
      if (/[,;，；]$/.test(text) || (!numbered && /[.。]$/.test(text))) continue;
      if (line.pageHeight && (line.y < line.pageHeight * 0.08 || line.y > line.pageHeight * 0.93))
        continue;
      if (repeated(line) || TOC_HEADING.test(text) || LIST_HEADING.test(text)) continue;
      candidates.push({
        line,
        text,
        numbered,
        depth: numberingDepth(text),
        size: bucket(line.size),
      });
    }
  }
  const headings: Heading[] = [];
  for (const candidate of candidates) {
    const previous = last(headings);
    if (
      previous &&
      previous.line.page === candidate.line.page &&
      previous.size === candidate.size &&
      !candidate.numbered &&
      candidate.line.y - previous.tail <= 1.6 * candidate.line.size
    ) {
      previous.text = clean(`${previous.text} ${candidate.text}`);
      previous.tail = candidate.line.y;
    } else headings.push({ ...candidate, tail: candidate.line.y });
  }
  const later = new Map<number, number>();
  for (const heading of headings)
    if (heading.line.page > 1) later.set(heading.size, (later.get(heading.size) || 0) + 1);
  const sections = headings.filter(
    (heading) => heading.line.page > 1 || heading.numbered || (later.get(heading.size) || 0) >= 2,
  );
  const count = new Map<number, number>();
  for (const heading of sections) count.set(heading.size, (count.get(heading.size) || 0) + 1);
  if (!sections.length) return [];
  const largest = Math.max(...sections.map((heading) => heading.size));
  const dropTitle =
    count.size > 1 &&
    (count.get(largest) ?? 0) <= 2 &&
    sections
      .filter((heading) => heading.size === largest)
      .every((heading) => heading.line.page <= 2);
  const sizes = [...count.keys()]
    .filter((size) => !(dropTitle && size === largest))
    .sort((a, b) => b - a)
    .slice(0, 4);
  const kept = sections.filter(
    (heading) => sizes.includes(heading.size) || (heading.numbered && heading.size <= body * 1.12),
  );
  return kept.map((heading) => ({
    title: heading.text,
    page: heading.line.page,
    depth: Math.min(heading.depth ?? Math.max(0, sizes.indexOf(heading.size)), 3),
  }));
}

function withIds(
  entries: { title: string; page: number; depth?: number }[],
  source: TocSource,
): TocEntry[] {
  const path: number[] = [];
  let previous = -1;
  return entries.map((entry) => {
    const depth = Math.max(0, Math.min(entry.depth ?? 0, previous + 1));
    path.length = depth + 1;
    path[depth] = (path[depth] ?? -1) + 1;
    previous = depth;
    for (let i = 0; i < depth; i++) path[i] ??= 0;
    return { id: path.join('.'), title: entry.title, depth, page: entry.page, source };
  });
}

/** A contents list for a document of `numPages` pages: from its printed contents page when it
 * has one, else from its headings; no entries when neither yields at least three. */
export async function generateToc(options: {
  numPages: number;
  getPageLines: PageReader;
  onProgress?: (state: { phase: TocPhase; done: number; total: number }) => void;
  signal?: AbortSignal;
}): Promise<{ items: TocEntry[]; source: TocSource | null }> {
  const { numPages, getPageLines, onProgress = () => {}, signal } = options;
  const cache = new Map<number, TocLine[]>();
  const check = () => {
    if (signal?.aborted) throw new TocAbortError();
  };
  const page = async (number: number) => {
    check();
    if (!cache.has(number)) cache.set(number, await getPageLines(number));
    return cache.get(number)!;
  };
  const report = (phase: TocPhase) => (done: number) =>
    onProgress({ phase, done, total: numPages });
  const printed = await tocFromPrintedPages(numPages, page, report('toc-page'));
  if (printed.length >= MIN_ENTRIES) {
    onProgress({ phase: 'toc-page', done: numPages, total: numPages });
    return { items: withIds(printed, 'toc-page'), source: 'toc-page' };
  }
  const pages: TocLine[][] = [];
  for (let number = 1; number <= numPages; number++) {
    pages.push(await page(number));
    onProgress({ phase: 'headings', done: number, total: numPages });
  }
  check();
  const headings = headingsFromFonts(pages);
  if (headings.length < MIN_ENTRIES || headings.length > Math.max(12, numPages * 4))
    return { items: [], source: null };
  return { items: withIds(headings, 'heuristic'), source: 'heuristic' };
}
