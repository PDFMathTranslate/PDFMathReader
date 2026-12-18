/** Electron's reading view (`readingView` in `src/features/reader/reading-position.mjs`) and this
 * app's. Both give an offset as how far the page's top-left corner is above and left of the
 * visible area, positive once scrolled into the page. Electron measures it in the page as shown,
 * after its crop; this app in the whole page, so `crop` moves and scales it. */
import type { RecentView } from '../storage/recents';

interface Crop {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const LIMIT = 16;
const clamp = (value: number) => Math.max(-LIMIT, Math.min(LIMIT, value));
const round = (value: number) => Math.round(value * 1e12) / 1e12;

/** An offset of Electron's, in the whole page; `start` and `end` are the axis's crop. */
export function electronOffsetToNsh(offset: number, start: number, end: number): number {
  return clamp(start + offset * (1 - start - end));
}

/** An offset in the whole page, as Electron measures it. */
export function nshOffsetToElectron(offset: number, start: number, end: number): number {
  return clamp((offset - start) / (1 - start - end));
}

/** How a document is being read, with this app's names. */
export interface SharedView {
  view: { page: number; offsetX: number; offsetY: number };
  zoom: number | null;
  fit: 'width' | 'height';
  pagesPerRow: 1 | 2 | 4;
  crop: Crop;
  direction: 'vertical' | 'horizontal';
  sidebar?: boolean;
  sidebarTab?: 'thumbnails' | 'outline' | 'annotations';
  showTranslations: boolean;
}

export function viewToElectron(shared: SharedView): RecentView {
  const { view, crop } = shared;
  return {
    page: view.page + 1,
    offsetX: nshOffsetToElectron(view.offsetX, crop.left, crop.right),
    offsetY: nshOffsetToElectron(view.offsetY, crop.top, crop.bottom),
    zoom: Math.max(0.1, Math.min(4, shared.zoom ?? 1)),
    fit: shared.zoom === null ? shared.fit : 'manual',
    direction: shared.direction,
    columns: shared.pagesPerRow,
    sidebar: shared.sidebar ?? true,
    showTranslations: shared.showTranslations,
    sidebarMode: shared.sidebarTab ?? 'thumbnails',
    cropX: round(crop.left + crop.right),
    cropY: round(crop.top + crop.bottom),
    cropLeft: crop.left,
    cropRight: crop.right,
    cropTop: crop.top,
    cropBottom: crop.bottom,
  };
}

/** `view` with this app's names; its crop when it has one, else `defaultCrop`. */
export function viewFromElectron(view: RecentView, defaultCrop: Crop): SharedView {
  const side = (own: number | undefined, total: number | undefined, fallback: number) =>
    own ?? (total === undefined ? fallback : total / 2);
  const crop = {
    left: side(view.cropLeft, view.cropX, defaultCrop.left),
    right: side(view.cropRight, view.cropX, defaultCrop.right),
    top: side(view.cropTop, view.cropY, defaultCrop.top),
    bottom: side(view.cropBottom, view.cropY, defaultCrop.bottom),
  };
  return {
    view: {
      page: view.page - 1,
      offsetX: electronOffsetToNsh(view.offsetX, crop.left, crop.right),
      offsetY: electronOffsetToNsh(view.offsetY, crop.top, crop.bottom),
    },
    zoom: view.fit === 'manual' ? view.zoom : null,
    fit: view.fit === 'height' ? 'height' : 'width',
    pagesPerRow: view.columns,
    crop,
    direction: view.direction,
    sidebar: view.sidebar,
    sidebarTab: view.sidebarMode ?? 'thumbnails',
    showTranslations: view.showTranslations,
  };
}
