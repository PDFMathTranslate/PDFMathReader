import { activeTabSignal } from '../session';

/** The reader shows pages one under another, or the gallery of page thumbnails. */
export type ViewMode = 'pages' | 'gallery';

/** What the page scale follows while no zoom is chosen: the page area's width or its height,
 * Electron's View › Fit Width (⌘0) and Fit Height (⌘9). */
export type FitMode = 'width' | 'height';

/** The layouts of Electron's View › Pages per Row: One Side (⌘1), Two Sides (⌘2), Quad Side (⌘3). */
export const PAGES_PER_ROW = [1, 2, 4] as const;

/** Electron's View › Layout: Vertical (pages one under another) or Horizontal (one beside
 * another, scrolling sideways). */
export const READING_DIRECTIONS = ['vertical', 'horizontal'] as const;
export type ReadingDirection = (typeof READING_DIRECTIONS)[number];
export type PagesPerRow = (typeof PAGES_PER_ROW)[number];

/** The active tab's view mode: `viewMode()` reads it, `viewMode.set(mode)` changes it. */
export const viewMode = activeTabSignal((tab) => tab.viewMode);

/** The active tab's pages per row (1, 2 or 4): read it for the menu's checkmarks; change it
 * with `setPagesPerRow`, which keeps the current page in view and animates the change. */
export const pagesPerRow = activeTabSignal((tab) => tab.pagesPerRow);

/** The active tab's fit: which edge the pages fit while `zoom()` is `null`. `fitMode()` with
 * `zoom() === null` gives Fit Width / Fit Height checkmarks; `fitWidth`/`fitHeight` change it. */
export const fitMode = activeTabSignal((tab) => tab.fit);

/** Switches the active tab between its pages and its page gallery. */
export function toggleViewMode(): void {
  viewMode.update((mode) => (mode === 'gallery' ? 'pages' : 'gallery'));
}

/** `setPagesPerRow(n)` for ⌘1/⌘2/⌘3 (1, 2, 4), `fitWidth()` for ⌘0 and `fitHeight()` for ⌘9,
 * kept in the session beside the zoom they change; `jumpToPage(i)` and `stepPage(±1)` move by
 * page and by row with Electron's glide. */
export {
  fitHeight,
  fitWidth,
  jumpToPage,
  readingDirection,
  setPagesPerRow,
  setReadingDirection,
  stepPage,
} from '../session';
