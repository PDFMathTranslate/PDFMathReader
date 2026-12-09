import { MAPPED_CROP, normalizeCrop } from '../../../shared/reader/crop-geometry.mjs';
import { mapCompactY } from './paragraph-compaction.mjs';

export {
  CROP_MAX,
  CROP_SIDES,
  cropFromView,
  cropIsActive,
  cropSidesValid,
  cropViewFields,
  normalizeCrop,
  setCropAxis,
} from '../../../shared/reader/crop-geometry.mjs';

// Prioritize readable visible pages while bounding individual backing stores.
// The smaller budget still fits a fit-width Retina page at full ratio, so its
// scroll preview or prefetch is not drawn a second time once it settles.
export function renderPixelRatio(width, height, screenRatio = 1, visible = true) {
  const bytes = (visible ? 64 : 24) * 1024 * 1024;
  return Math.min(
    Math.max(1, screenRatio),
    Math.sqrt(bytes / (width * height * 4)),
    16384 / Math.max(width, height),
  );
}

// Keep scrolling text sharp on Retina displays while bounding pixel work.
export function scrollPixelRatio(width, height, screenRatio = 1) {
  return renderPixelRatio(width, height, screenRatio, false);
}

/**
 * Crop fractions are stored against the original PDF page.  A compacted page
 * has a shorter coordinate space, so project the two vertical crop boundaries
 * through its removed bands before handing the crop to layout or rendering.
 */
export function mapCompactedCrop(crop, page) {
  const normalized = normalizeCrop(crop),
    cuts = page?.paragraphCompaction,
    compactHeight = page?.height;
  if (!normalized.y || !cuts?.length || !(compactHeight > 0)) return normalized;
  const originalHeight = compactHeight + cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0);
  // A crop entirely inside a removed band still needs a drawable frame.
  const minimum = Math.min(1, compactHeight);
  const start = Math.min(
    mapCompactY(originalHeight * normalized.top, cuts),
    compactHeight - minimum,
  );
  const end = Math.max(
    mapCompactY(originalHeight * (1 - normalized.bottom), cuts),
    start + minimum,
  );
  const mappedTop = start / compactHeight,
    mappedBottom = Math.max(0, 1 - end / compactHeight);
  const mapped = {
    ...normalized,
    top: mappedTop,
    bottom: mappedBottom,
    y: mappedTop + mappedBottom,
  };
  Object.defineProperty(mapped, MAPPED_CROP, { value: true, enumerable: false });
  return mapped;
}

// Render the retained area, rather than spending the bitmap budget on margins
// that the crop frame hides. Coordinates follow the displayed page space.
export function renderFrame(width, height, crop = { x: 0, y: 0 }, page) {
  const normalized = mapCompactedCrop(crop, page),
    x = normalized.left,
    y = normalized.top,
    right = normalized.right,
    bottom = normalized.bottom;
  return {
    x: width * x,
    y: height * y,
    width: width * (1 - x - right),
    height: height * (1 - y - bottom),
    fullWidth: width,
    fullHeight: height,
  };
}
