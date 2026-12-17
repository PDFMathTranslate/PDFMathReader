import { computed, signal, untracked } from 'nsh';
import { activeTab, applyCrop, currentDocument, pageCrop, type Tab } from '../session';
import { preferences } from '../settings/preferences';
import {
  cropIsActive,
  NO_CROP,
  normalizeCrop,
  type PageCrop,
  stepCrop,
  TRIM_DEFAULT,
} from './crop-geometry';

export { pageCrop } from '../session';
export type { PageCrop } from './crop-geometry';

/** Whether the active tab's pages are cropped: View › Page Crop › Trim Margins's checkmark. */
export const trimMargins = computed(() => cropIsActive(pageCrop()));

/** Whether View › Page Crop › Adjust Crop… has its dialog open. */
export const cropDialogOpen = signal(false);

/** Each tab's last crop before Trim Margins turned it off, so Trim Margins turns it back on. */
const trimmed = new WeakMap<Tab, PageCrop>();

/** View › Page Crop › Trim Margins, as Electron's `toggledCrop`: a cropped document goes back to
 * whole pages; an uncropped one takes the crop it had before, else the default page crop when
 * one is set, else 10% of each axis. */
export function toggleTrimMargins(): void {
  const tab = untracked(activeTab);
  if (!untracked(currentDocument)) return;
  const crop = untracked(tab.crop);
  if (cropIsActive(crop)) {
    trimmed.set(tab, crop);
    applyCrop(NO_CROP);
    return;
  }
  const before = trimmed.get(tab);
  if (before) {
    applyCrop(before);
    return;
  }
  const settings = untracked(preferences);
  const defaults = { x: settings.defaultPageCropX, y: settings.defaultPageCropY };
  applyCrop(
    normalizeCrop(defaults.x || defaults.y ? defaults : { x: TRIM_DEFAULT, y: TRIM_DEFAULT }),
  );
}

/** View › Page Crop › Crop More / Less Horizontally (`x`) or Vertically (`y`): 5% of the axis. */
export function adjustCrop(axis: 'x' | 'y', step: 1 | -1): void {
  if (!untracked(currentDocument)) return;
  applyCrop(stepCrop(untracked(pageCrop), axis, step));
}

/** View › Page Crop › Reset Crop: whole pages again. */
export function resetCrop(): void {
  if (untracked(currentDocument)) applyCrop(NO_CROP);
}

/** View › Page Crop › Adjust Crop…: opens the crop dialog on the current page. */
export function openCropDialog(): void {
  if (untracked(currentDocument)) cropDialogOpen.set(true);
}
