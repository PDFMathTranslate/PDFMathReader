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
}

export interface PageLayerProps {
  page: () => PageGeometry;
}
