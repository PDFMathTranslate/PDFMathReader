import { activeTabSignal } from '../session';

/** The reader shows pages one under another, or the gallery of page thumbnails. */
export type ViewMode = 'pages' | 'gallery';

/** The active tab's view mode: `viewMode()` reads it, `viewMode.set(mode)` changes it. */
export const viewMode = activeTabSignal((tab) => tab.viewMode);

/** Switches the active tab between its pages and its page gallery. */
export function toggleViewMode(): void {
  viewMode.update((mode) => (mode === 'gallery' ? 'pages' : 'gallery'));
}
