import { signal, Storage } from 'nsh';
import type { PdfInfo } from 'pdf-native';

export interface LibraryEntry {
  id: string;
  title: string;
  pageCount: number;
  openedAt: number;
  /** The file it was opened from, when it came from a path (dropped on the window or handed over
   * by the system); a document opened through the picker or made by a page edit has none. */
  sourcePath?: string;
}

const KEY = 'library';
const LIMIT = 50;

export const library = signal<LibraryEntry[]>([]);

async function save(entries: LibraryEntry[]): Promise<void> {
  library.set(entries);
  await Storage.setItem(KEY, JSON.stringify(entries));
}

export async function loadLibrary(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  library.set(saved ? (JSON.parse(saved) as LibraryEntry[]) : []);
}

/** Puts `info` first among the recent documents, with `sourcePath` when it was opened from a
 * file (else the path it was opened from before, if any). */
export async function remember(info: PdfInfo, sourcePath?: string): Promise<void> {
  const before = library().find((other) => other.id === info.id)?.sourcePath;
  const path = sourcePath ?? before;
  const entry: LibraryEntry = {
    id: info.id,
    title: info.title,
    pageCount: info.pages.length,
    openedAt: Date.now(),
    ...(path ? { sourcePath: path } : {}),
  };
  await save([entry, ...library().filter((other) => other.id !== info.id)].slice(0, LIMIT));
}

/** The file document `id` was opened from, when the library knows one. */
export function sourcePathOf(id: string): string | null {
  return library().find((entry) => entry.id === id)?.sourcePath ?? null;
}

export async function forget(id: string): Promise<void> {
  await save(library().filter((entry) => entry.id !== id));
}

/** Empties the recent documents (File › Recent Documents › Clear Menu). The documents stay in the
 * app's storage, so tabs that show them keep working. */
export async function clearLibrary(): Promise<void> {
  await save([]);
}
