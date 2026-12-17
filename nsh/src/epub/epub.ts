import { untracked } from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { preferences } from '../settings/preferences';

/** Whether `name` (a file name or path) is an EPUB book. */
export function isEpub(name: string): boolean {
  return name.toLowerCase().endsWith('.epub');
}

/** Settings › Experimental › Support EPUB files is on. */
export function epubEnabled(): boolean {
  return untracked(preferences).epubEnabled;
}

/** What the open panel offers: PDFs, and EPUB books while EPUB support is on. */
export function openableExtensions(): string[] {
  return epubEnabled() ? ['pdf', 'epub'] : ['pdf'];
}

/** Whether a dropped or handed-over file can be opened now. */
export function openablePath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower.endsWith('.pdf') || (isEpub(lower) && epubEnabled());
}

/** Imports a book as a paged document (`Pdf.importEpub…`): from a path the user dropped, or one
 * the system handed over (`opened`). */
export function importEpubPath(path: string, opened: boolean): Promise<PdfInfo> {
  return opened ? Pdf.importOpenedEpubPath(path) : Pdf.importEpubPath(path);
}
