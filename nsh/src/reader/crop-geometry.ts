/** How much of each edge of every page the reader hides, as fractions of the page's width (left,
 * right) and height (top, bottom), measured against the uncropped page. Electron's
 * `shared/reader/crop-geometry.mjs`: `x` and `y` are the totals of an axis, the amounts its
 * Crop More / Crop Less commands change. */
export interface PageCrop {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** The most an axis may lose: 80%, so a page always keeps a fifth of its size. */
export const CROP_MAX = 0.8;
/** The step of Crop More and Crop Less: 5% of the axis. */
export const CROP_STEP = 0.05;
/** What Trim Margins trims when nothing was cropped before and no default crop is set. */
export const TRIM_DEFAULT = 0.1;

export const NO_CROP: PageCrop = { left: 0, right: 0, top: 0, bottom: 0 };

const clamp = (value: unknown, maximum = CROP_MAX) => {
  const number = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  return Math.max(0, Math.min(maximum, number));
};

/** The sides of an axis, scaled down together when they would hide more than `CROP_MAX`. */
function axis(first: number, second: number): [number, number] {
  const sum = first + second;
  if (sum <= CROP_MAX) return [first, second];
  const scale = CROP_MAX / sum;
  return [first * scale, second * scale];
}

/** A crop with every side a number in 0–0.8 and each axis at most 0.8; `x` and `y` totals
 * (Electron's older form) are split evenly between their two sides. Anything unreadable is 0. */
export function normalizeCrop(value: unknown = {}): PageCrop {
  const crop = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const side = (name: keyof PageCrop, total: 'x' | 'y') =>
    name in crop ? clamp(crop[name]) : clamp(crop[total]) / 2;
  const [left, right] = axis(side('left', 'x'), side('right', 'x'));
  const [top, bottom] = axis(side('top', 'y'), side('bottom', 'y'));
  return { left, right, top, bottom };
}

/** An axis's total: `x` is left and right together, `y` top and bottom. */
export function cropTotal(crop: PageCrop, which: 'x' | 'y'): number {
  return (
    Math.round((which === 'x' ? crop.left + crop.right : crop.top + crop.bottom) * 1e12) / 1e12
  );
}

export function cropIsActive(crop: PageCrop): boolean {
  return cropTotal(crop, 'x') > 0 || cropTotal(crop, 'y') > 0;
}

/** Electron's `setCropAxis`: the axis set to `total`, its sides keeping their split (an uncropped
 * axis starts even). */
export function setCropAxis(crop: PageCrop, which: 'x' | 'y', total: number): PageCrop {
  const next = clamp(total);
  const [first, second] =
    which === 'x' ? (['left', 'right'] as const) : (['top', 'bottom'] as const);
  const current = crop[first] + crop[second];
  const ratio = current > 0 ? crop[first] / current : 0.5;
  const start = Math.round(next * ratio * 1e12) / 1e12;
  return { ...crop, [first]: start, [second]: Math.round((next - start) * 1e12) / 1e12 };
}

/** Crop More (`step` 1) or Crop Less (`-1`) on an axis: 5% more or less, within 0–80%, as
 * Electron's `crop:x:more` and its siblings. */
export function stepCrop(crop: PageCrop, which: 'x' | 'y', step: 1 | -1): PageCrop {
  const next = Math.round((cropTotal(crop, which) + step * CROP_STEP) * 100) / 100;
  return setCropAxis(crop, which, Math.max(0, Math.min(CROP_MAX, next)));
}

export function sameCrop(a: PageCrop, b: PageCrop): boolean {
  return (['left', 'right', 'top', 'bottom'] as const).every(
    (side) => Math.abs(a[side] - b[side]) < 1e-9,
  );
}

/** A page's size once cropped, in the units of `width` and `height`. */
export function croppedSize(
  size: { width: number; height: number },
  crop: PageCrop,
): { width: number; height: number } {
  return {
    width: size.width * (1 - crop.left - crop.right),
    height: size.height * (1 - crop.top - crop.bottom),
  };
}
