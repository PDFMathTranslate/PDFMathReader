import type { CompactCut } from '../translation/compaction';
import type { PageCrop } from './crop-geometry';

/** A page as one page layer sees it. Layers are absolutely positioned over
 * the page image, which is `widthPt * scale` by `heightPt * scale` view
 * points. PDF coordinates in this app are page points with a top-left
 * origin and y growing downwards (the backend's `/api/layout` frame). */
export interface PageGeometry {
  docId: string;
  /** Zero-based. */
  index: number;
  widthPt: number;
  heightPt: number;
  /** View points per PDF point. */
  scale: number;
  /** What the reader hides of the page's edges; layers keep drawing on the whole page, which the
   * reader shifts and clips. */
  crop?: PageCrop;
  /** Optimize Paragraph Gaps: bands of the page (points from its top) the reader leaves out; the
   * page shows shorter by them, and layers place what they draw with `compactY` / `compactRect`
   * (`../translation/compaction`). */
  cuts?: CompactCut[];
}

/** The width of a page as shown, in its points: its width less what the crop hides. */
export function shownWidth(page: PageGeometry): number {
  return page.widthPt * (1 - (page.crop?.left ?? 0) - (page.crop?.right ?? 0));
}

/** The height of a page as shown, in its points: less what the crop hides and the cuts remove. */
export function shownHeight(page: PageGeometry): number {
  const removed = (page.cuts ?? []).reduce((sum, cut) => sum + cut.end - cut.start, 0);
  return page.heightPt * (1 - (page.crop?.top ?? 0) - (page.crop?.bottom ?? 0)) - removed;
}

export interface PageLayerProps {
  page: () => PageGeometry;
}
