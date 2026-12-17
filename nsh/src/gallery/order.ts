/** Page arrangements and the contact-sheet geometry of the page gallery, as the Electron app's
 * `page-gallery-order.mjs` and `page-gallery-layout.mjs`, with zero-based page indices. An
 * `order` lists the source page of every position in the new document, so pasted copies repeat
 * an index. A gap is the slot before position `gap`: 0 is the start and `count` is the end. */

/** The indices `from` to `to`, both included, in either direction given. */
export function span(from: number, to: number): number[] {
  const low = Math.min(from, to);
  return Array.from({ length: Math.abs(from - to) + 1 }, (_, index) => low + index);
}

function sequence(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index);
}

function unchanged(order: number[], count: number): boolean {
  return order.length === count && order.every((page, index) => page === index);
}

/** Moves `pages` as one block into `gap`; null when nothing would change. */
export function movePages(count: number, pages: readonly number[], gap: number): number[] | null {
  const moving = [...new Set(pages)].filter((page) => page >= 0 && page < count);
  moving.sort((a, b) => a - b);
  if (!moving.length) return null;
  const rest = sequence(count).filter((page) => !moving.includes(page));
  const at = Math.max(0, Math.min(count, gap)) - moving.filter((page) => page < gap).length;
  const order = [...rest.slice(0, at), ...moving, ...rest.slice(at)];
  return unchanged(order, count) ? null : order;
}

/** Leaves `pages` out; null when nothing would be removed or no page would remain. */
export function deletePages(count: number, pages: readonly number[]): number[] | null {
  const order = sequence(count).filter((page) => !pages.includes(page));
  return order.length && order.length < count ? order : null;
}

export type MoveAction = 'move-first' | 'move-earlier' | 'move-later' | 'move-last';

/** The gap a context menu's move goes to. */
export function menuGap(count: number, pages: readonly number[], action: MoveAction): number {
  if (action === 'move-first') return 0;
  if (action === 'move-last') return count;
  if (action === 'move-earlier') return Math.max(0, Math.min(...pages) - 1);
  return Math.min(count, Math.max(...pages) + 2);
}

/** Where each source page first appears after an arrangement. */
export function arrangedPositions(order: readonly (number | null)[]): Map<number, number> {
  const positions = new Map<number, number>();
  order.forEach((page, index) => {
    if (page !== null && !positions.has(page)) positions.set(page, index);
  });
  return positions;
}

export const GALLERY_PADDING = 32;
export const GAP_X = 48;
export const LABEL_HEIGHT = 48;
export const ROW_GAP = 24;
export const TILE = 150;
const MAX_ASPECT = 1.6;

export interface GalleryFrame {
  index: number;
  row: number;
  /** The page image's size and its place in its cell, the image bottom-aligned in the row. */
  width: number;
  height: number;
  x: number;
  y: number;
}

export interface GalleryRow {
  index: number;
  start: number;
  end: number;
  imageHeight: number;
}

export interface GalleryLayout {
  columns: number;
  cell: number;
  frames: GalleryFrame[];
  rows: GalleryRow[];
}

/** Pages fit a `TILE`-wide box (portrait pages grow up to `TILE * 1.6` tall), columns spread
 * across the width inside the padding, and every row bottom-aligns its pages so the page
 * numbers beneath them line up. */
export function buildGalleryLayout(
  pages: readonly { width: number; height: number }[],
  width: number,
): GalleryLayout {
  const inner = Math.max(TILE, width - GALLERY_PADDING * 2);
  const columns = Math.max(1, Math.floor((inner + GAP_X) / (TILE + GAP_X)));
  const cell = inner / columns;
  const frames: GalleryFrame[] = [];
  const rows: GalleryRow[] = [];
  for (let start = 0; start < pages.length; start += columns) {
    const end = Math.min(pages.length, start + columns);
    let imageHeight = 0;
    for (let index = start; index < end; index++) {
      const page = pages[index];
      const scale = Math.min(TILE / page.width, (TILE * MAX_ASPECT) / page.height);
      const frame = {
        index,
        row: rows.length,
        width: page.width * scale,
        height: page.height * scale,
        x: 0,
        y: 0,
      };
      frame.x = (cell - frame.width) / 2;
      imageHeight = Math.max(imageHeight, frame.height);
      frames.push(frame);
    }
    for (let index = start; index < end; index++)
      frames[index].y = imageHeight - frames[index].height;
    rows.push({ index: rows.length, start, end, imageHeight });
  }
  return { columns, cell, frames, rows };
}

export type StepKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Home' | 'End';

/** Keyboard movement through the grid: the next selected index. */
export function galleryStep(columns: number, count: number, index: number, key: StepKey): number {
  if (!count) return index;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns }[key];
  const next = index + step;
  if (next < 0) return step === -1 ? 0 : index;
  if (next >= count)
    return Math.floor(index / columns) < Math.floor((count - 1) / columns) ? count - 1 : index;
  return next;
}
