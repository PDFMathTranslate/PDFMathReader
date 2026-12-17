import { effect, signal, untracked } from 'nsh';
import { Pdf } from 'pdf-native';
import { readingAids } from './preferences';

/** Grows each time page images change for the same document and size (watermark removal
 * switched on or off). Read it in the key of a page or thumbnail render so it is fetched
 * again: `Pdf.renderPage` then serves the other variant. */
export const renderRevision = signal(0);

const squash = (text: string) => text.replace(/\s+/g, '').toLowerCase();

/** Electron's `hiddenTextMatcher`: whether `text` only holds watermark runs, the whole of one
 * (two characters or more) or a piece of all of them run together (three or more). */
export function matchesWatermark(text: string, runs: readonly string[]): boolean {
  const parts = new Set(runs.map(squash).filter(Boolean));
  const value = squash(text);
  if (!value || !parts.size) return false;
  return (
    (value.length >= 2 && parts.has(value)) ||
    (value.length >= 3 && [...parts].join('').includes(value))
  );
}

/** The backend's layout paragraphs of a page (zero-based `index`) without those that only hold
 * the text of a removed watermark, so they are neither covered by a translation nor sent to be
 * translated, as Electron's `withoutWatermarks`. The paragraphs as they are while removal is
 * off or the page has no watermark text. */
export async function withoutWatermarks<T extends { text: string }>(
  docId: string,
  index: number,
  paragraphs: T[],
): Promise<T[]> {
  if (!untracked(readingAids).watermarkRemovalEnabled) return paragraphs;
  try {
    const runs = await Pdf.watermarkTexts(docId, index);
    return runs.length ? paragraphs.filter((p) => !matchesWatermark(p.text, runs)) : paragraphs;
  } catch {
    return paragraphs;
  }
}

let applied: boolean | null = null;

/** Keeps the native module's watermark removal in step with Settings › Experimental › Remove
 * watermarks. While on, `Pdf.renderPage`, `pageText` and `searchPage` serve a copy of each
 * document without its watermarks (`ext/pdf-native/src/watermark.rs`). */
effect(() => {
  const enabled = readingAids().watermarkRemovalEnabled;
  if (enabled === applied) return;
  const first = applied === null;
  applied = enabled;
  Pdf.setWatermarkRemoval(enabled);
  if (!first || enabled) untracked(() => renderRevision.update((value) => value + 1));
});
