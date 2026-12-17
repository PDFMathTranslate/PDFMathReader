import { untracked } from 'nsh';
import type { PdfInfo } from 'pdf-native';
import { pagesPerRow } from '../reader/mode';
import { activeTab, PAGE_FRAME, pageAreaWidth, pageScale, toolbarHeight } from '../session';
import { PAGE_GUTTER } from '../shell/theme';

/** A box in the gallery's frame: the whole workspace under the toolbar, sidebar included. */
export interface Frame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Where the reader shows page `index` (zero-based) now, in the page area's frame, or `null`
 * when it does not show it. The reader may register one (`setReaderPageFrames`) to measure its
 * pages; without it the gallery works the frame out from the reader's layout. */
export type ReaderPageFrames = (index: number) => Frame | null;

let readerFrames: ReaderPageFrames | null = null;

/** Lets the reader tell the gallery where its pages are, for the page's flight between them.
 * Pass `null` when the reader goes. */
export function setReaderPageFrames(frames: ReaderPageFrames | null): void {
  readerFrames = frames;
}

let pageAreaLeft: () => number = () => 0;

/** Tells the gallery where the page area starts: the gallery covers the sidebar as well, as
 * Electron's `.page-gallery { inset: 0 }`, so the reader's pages sit that far into its frame. */
export function setPageAreaLeft(left: () => number): void {
  pageAreaLeft = left;
}

/** The pages of a row of the reader, and the page's place in it. */
function rowOf(index: number, count: number) {
  const row = Math.floor(index / count);
  return { row, start: row * count, column: index - row * count };
}

/** The page's image box, inside its 1-point frame, when its row's top is at `top`. */
function pageBox(doc: PdfInfo, index: number, top: number): Frame {
  const scale = untracked(pageScale);
  const count = untracked(pagesPerRow);
  const { start, column } = rowOf(index, count);
  const pages = doc.pages.slice(start, start + count);
  const widths = pages.map((page) => page.width * scale + PAGE_FRAME);
  const total = widths.reduce((sum, width) => sum + width, 0) + (pages.length - 1) * PAGE_GUTTER;
  let left = Math.max(PAGE_GUTTER, (untracked(pageAreaWidth) - total) / 2);
  for (let each = 0; each < column; each++) left += widths[each] + PAGE_GUTTER;
  const size = doc.pages[index];
  return {
    x: untracked(pageAreaLeft) + left + PAGE_FRAME / 2,
    y: top + PAGE_FRAME / 2,
    width: size.width * scale,
    height: size.height * scale,
  };
}

/** The height of reader row `row`: its tallest page and its frame. */
function rowHeight(doc: PdfInfo, row: number): number {
  const count = untracked(pagesPerRow);
  const pages = doc.pages.slice(row * count, row * count + count);
  return Math.max(...pages.map((page) => page.height), 0) * untracked(pageScale) + PAGE_FRAME;
}

/** Where the reader shows page `index` now: measured by the reader when it registered, else
 * from the tab's scroll position (the row at the viewport's top and how far into it). */
export function readerPageFrame(doc: PdfInfo, index: number): Frame | null {
  const measured = readerFrames?.(index);
  if (measured) return measured;
  const position = untracked(activeTab).scrollPosition;
  const { row } = rowOf(index, untracked(pagesPerRow));
  if (!position) return landingFrame(doc, index);
  let top = -position.offset;
  for (let each = position.index; each < row; each++) top += rowHeight(doc, each) + PAGE_GUTTER;
  for (let each = row; each < position.index; each++) top -= rowHeight(doc, each) + PAGE_GUTTER;
  return pageBox(doc, index, top);
}

/** Where the reader puts page `index` when it goes to it: its row's top just below the toolbar,
 * as the reader's navigation places a page. */
export function landingFrame(doc: PdfInfo, index: number): Frame {
  return pageBox(doc, index, untracked(toolbarHeight) + PAGE_GUTTER);
}
