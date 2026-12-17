import { signal, untracked } from 'nsh';
import { Pdf } from 'pdf-native';
import { renderRevision } from '../aids/watermark';
import { preferences } from '../settings/preferences';
import { pageTranslation } from './scheduler';
import { shownParagraphs, showTranslations } from './state';

/** A band of a page, in PDF points from its top, that Optimize Paragraph Gaps removes. */
export interface CompactCut {
  start: number;
  end: number;
}

/** Electron's `compactBands`: from which rows of the page hold ink (`occupied`, `rowScale` rows
 * a point), the cuts that trim the margins above the first and below the last row to half a
 * paragraph gap and every blank run between rows to one and a half lines. `edgesOnly` keeps the
 * gaps between rows. */
export function compactBands(
  occupied: boolean[],
  rowScale: number,
  pageHeight: number,
  lineHeight: number,
  edgesOnly = false,
): CompactCut[] {
  const first = occupied.findIndex(Boolean);
  let last = -1;
  for (let row = occupied.length - 1; row >= 0; row--)
    if (occupied[row]) {
      last = row;
      break;
    }
  if (first < 0) return [];
  const target = 1.5 * lineHeight;
  const cuts: CompactCut[] = [];
  const edge = target / 2;
  const leadingEnd = first / rowScale - edge;
  const trailingStart = (last + 1) / rowScale + edge;
  if (leadingEnd > 2) cuts.push({ start: 0, end: leadingEnd });
  for (let row = first; !edgesOnly && row < last;) {
    if (occupied[row]) {
      row++;
      continue;
    }
    const start = row;
    while (row < last && !occupied[row]) row++;
    const gap = (row - start) / rowScale;
    if (gap > target + 2) cuts.push({ start: start / rowScale + target, end: row / rowScale });
  }
  if (pageHeight - trailingStart > 2) cuts.push({ start: trailingStart, end: pageHeight });
  return cuts.filter((cut) => cut.start >= 0 && cut.end <= pageHeight && cut.end > cut.start);
}

/** Electron's `mapCompactY`: where `y` of the full page lands on the compacted page, or with
 * `inverse`, where `y` of the compacted page was. */
export function mapCompactY(y: number, cuts: CompactCut[], inverse = false): number {
  let removed = 0;
  for (const cut of cuts) {
    const edge = inverse ? cut.start - removed : cut.start;
    if (y <= edge) break;
    if (inverse) removed += cut.end - cut.start;
    else removed += Math.min(y, cut.end) - cut.start;
  }
  return y + (inverse ? removed : -removed);
}

/** Electron's `mapCompactRect`: a rectangle (`y`, `height` in points) mapped as `mapCompactY`. */
export function mapCompactRect<T extends { y: number; height?: number }>(
  rect: T,
  cuts: CompactCut[],
  inverse = false,
): T {
  if (!Number.isFinite(rect.y)) return rect;
  const y = mapCompactY(rect.y, cuts, inverse);
  return {
    ...rect,
    y,
    ...(rect.height !== undefined && Number.isFinite(rect.height)
      ? { height: mapCompactY(rect.y + rect.height, cuts, inverse) - y }
      : {}),
  };
}

/** The page's height after `cuts`. */
export function compactHeight(heightPt: number, cuts: CompactCut[]): number {
  return heightPt - cuts.reduce((sum, cut) => sum + cut.end - cut.start, 0);
}

/** Electron's `typicalLineHeight`, from the page's text lines (`h` their height, `y` their
 * top, in points): the median distance between successive lines within 0.8 to 2 times the median
 * line height, else that height × 1.2; `null` without lines. */
export function typicalLineHeight(lines: { y: number; h: number }[]): number | null {
  const sizes = lines
    .map((line) => line.h)
    .filter((size) => size > 4 && size < 60)
    .sort((a, b) => a - b);
  if (!sizes.length) return null;
  const font = sizes[Math.floor(sizes.length / 2)];
  const ys = lines.map((line) => line.y).sort((a, b) => a - b);
  const advances = ys
    .slice(1)
    .map((y, index) => y - ys[index])
    .filter((gap) => gap >= font * 0.8 && gap <= font * 2)
    .sort((a, b) => a - b);
  return advances.length ? advances[Math.floor(advances.length / 2)] : font * 1.2;
}

/** What Optimize Paragraph Gaps knows of a page: which rows of its render hold ink, its typical
 * line height, and whether it is turned (Electron leaves rotated pages whole). */
interface PageScan {
  rows: boolean[];
  lineHeight: number;
  turned: boolean;
}

const scans = new Map<string, PageScan | null>();
/** Bumped when a scan arrives, so the pages' heights follow. */
const scanVersion = signal(0);

function scanKey(docId: string, index: number): string {
  return `${docId}:${index}:${untracked(renderRevision)}`;
}

/** Scans page `index` for Optimize Paragraph Gaps once (`Pdf.inkRows` on its render, its text
 * lines for the line height), while the setting is on. The reader asks for the pages it shows,
 * so a long document is not scanned whole. */
export function requestPageScan(docId: string, index: number): void {
  if (!untracked(preferences).optimizeParagraphGaps) return;
  const key = scanKey(docId, index);
  if (scans.has(key)) return;
  scans.set(key, null);
  void Promise.all([Pdf.inkRows(docId, index), Pdf.pageText(docId, index).catch(() => null)]).then(
    ([rows, text]) => {
      scans.set(key, {
        rows,
        lineHeight: typicalLineHeight(text?.lines ?? []) ?? 14.4,
        turned: (text?.turns ?? 0) !== 0,
      });
      scanVersion.update((value) => value + 1);
    },
    () => scans.delete(key),
  );
}

/** Optimize Paragraph Gaps: the bands of page `index` (`heightPt` tall) to remove, in points
 * from its top: Electron's `compactBands` over the rows of the page's render that hold ink. A
 * shown translation's cover is blank but for its laid-out lines, as Electron paints the
 * translations into its scan; one not drawn yet counts its whole box. `[]` while the setting is off, the page is not
 * scanned yet or is turned, or a Python kernel's translated page shows over it. Reactive. The
 * reader decides where it applies (Electron: vertical, one page a row, reading mode). */
export function pageCompaction(docId: string, index: number, heightPt: number): CompactCut[] {
  if (!preferences().optimizeParagraphGaps) return [];
  renderRevision();
  scanVersion();
  const scan = scans.get(scanKey(docId, index));
  if (!scan || scan.turned || !scan.rows.length || !(heightPt > 0)) return [];
  const rowScale = scan.rows.length / heightPt;
  const occupied = [...scan.rows];
  if (showTranslations()) {
    const page = pageTranslation({ docId, index });
    if (page?.math) return [];
    const rowsOf = (top: number, bottom: number) => [
      Math.max(0, Math.floor(top * rowScale)),
      Math.min(occupied.length, Math.ceil(bottom * rowScale)),
    ];
    const drawn = new Map(shownParagraphs(docId, index)().map((item) => [item.id, item]));
    for (const paragraph of page?.paragraphs ?? []) {
      if (page?.translations[paragraph.id] === undefined) continue;
      const shown = drawn.get(paragraph.id);
      if (shown) {
        const [top, bottom] = rowsOf(shown.cover.y, shown.cover.y + shown.cover.height);
        for (let row = top; row < bottom; row++) occupied[row] = false;
        for (const line of shown.lines) {
          const [from, to] = rowsOf(line.box.y, line.box.y + line.box.height);
          for (let row = from; row < to; row++) occupied[row] = true;
        }
        continue;
      }
      const font = paragraph.fontSize || 12;
      const pad = Math.max(3, font * 0.28);
      const [top, bottom] = rowsOf(
        paragraph.y - pad,
        paragraph.y + Math.max(paragraph.height, font * 1.1) + pad,
      );
      for (let row = top; row < bottom; row++) occupied[row] = true;
    }
  }
  return compactBands(occupied, rowScale, heightPt, scan.lineHeight);
}

/** Where `y` (page points from the top) of `page` shows: below the cuts above it removed. */
export function compactY(page: { cuts?: CompactCut[] }, y: number): number {
  return page.cuts?.length ? mapCompactY(y, page.cuts) : y;
}

/** A box of `page` (`y` and `height` in points) as it shows after the cuts. */
export function compactRect<T extends { y: number; height: number }>(
  page: { cuts?: CompactCut[] },
  rect: T,
): T {
  return page.cuts?.length ? mapCompactRect(rect, page.cuts) : rect;
}

/** Where a point `y` of the shown (compacted) page is on the whole page: for pointer input. */
export function expandY(page: { cuts?: CompactCut[] }, y: number): number {
  return page.cuts?.length ? mapCompactY(y, page.cuts, true) : y;
}

/** The bands of a page `heightPt` tall that `cuts` keep, in page points. */
export function keptBands(heightPt: number, cuts: CompactCut[]): CompactCut[] {
  const bands: CompactCut[] = [];
  let start = 0;
  for (const cut of cuts) {
    if (cut.start > start) bands.push({ start, end: cut.start });
    start = Math.max(start, cut.end);
  }
  if (heightPt > start) bands.push({ start, end: heightPt });
  return bands;
}
