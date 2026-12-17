import { untracked } from 'nsh';
import type { PdfInfo } from 'pdf-native';
import { activeTab, onDocumentOpened } from '../session';
import { preferences } from '../settings/preferences';
import { alignPages } from '../shell/page-commands';

/** Whether `info`'s pages differ in width, counted in tenths of a point as Electron does. */
export function hasMixedWidths(info: Pick<PdfInfo, 'pages'>): boolean {
  return new Set(info.pages.map((size) => Math.round((size.width + Number.EPSILON) * 10))).size > 1;
}

/** Electron's `autoAlignDocumentWidth`: with Settings › General › Automatically align document
 * widths on, a document opened with pages of different widths is aligned at once, as Edit ›
 * Align Page Widths would (a new version scaled to the most common width). Edits and restored
 * tabs are not opens, so a document the user reshaped is left alone. Importing this module
 * installs it. */
onDocumentOpened((info) => {
  if (!untracked(preferences).autoAlignDocumentWidth || !hasMixedWidths(info)) return;
  if (untracked(untracked(activeTab).document)?.id !== info.id) return;
  void alignPages('width');
});
