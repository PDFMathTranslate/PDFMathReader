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
  /** Pinned from the start page's menu (Electron's Pin): kept before the others. */
  pinned?: boolean;
  /** The first page's width over its height, so its cover keeps the page's shape. */
  aspect?: number;
}

const KEY = 'library';
/** Electron's `maxUnpinnedRecents`: pinned documents all stay, the unpinned ones up to ten. */
export const MAX_UNPINNED = 10;

export const library = signal<LibraryEntry[]>([]);

async function save(entries: LibraryEntry[]): Promise<void> {
  const ordered = [
    ...entries.filter((entry) => entry.pinned),
    ...entries.filter((entry) => !entry.pinned).slice(0, MAX_UNPINNED),
  ];
  library.set(ordered);
  await Storage.setItem(KEY, JSON.stringify(ordered));
}

export async function loadLibrary(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  library.set(saved ? (JSON.parse(saved) as LibraryEntry[]) : []);
}

/** Puts `info` first among the recent documents, with `sourcePath` when it was opened from a
 * file (else the path it was opened from before, if any). */
export async function remember(info: PdfInfo, sourcePath?: string): Promise<void> {
  const previous = library().find((other) => other.id === info.id);
  const path = sourcePath ?? previous?.sourcePath;
  const first = info.pages[0];
  const entry: LibraryEntry = {
    id: info.id,
    title: info.title,
    pageCount: info.pages.length,
    openedAt: Date.now(),
    ...(first && first.height > 0 ? { aspect: first.width / first.height } : {}),
    ...(path ? { sourcePath: path } : {}),
    ...(previous?.pinned ? { pinned: true } : {}),
  };
  await save([entry, ...library().filter((other) => other.id !== info.id)]);
}

/** The file document `id` was opened from, when the library knows one. */
export function sourcePathOf(id: string): string | null {
  return library().find((entry) => entry.id === id)?.sourcePath ?? null;
}

/** Puts `info` where document `oldId` was among the recent documents, with its pin, opening time
 * and source file: a device's edit the app imported again as a new document, or a page edit
 * (`keepSource` false, as the edited document is no longer the file it was opened from), which
 * Electron saves into the same recent entry. Without `oldId` among them (a device's own import),
 * `info` comes first. */
export async function replaceInLibrary(
  oldId: string | null,
  info: PdfInfo,
  keepSource = true,
): Promise<void> {
  const entries = library();
  const index = oldId ? entries.findIndex((entry) => entry.id === oldId) : -1;
  if (index < 0) {
    await remember(info);
    return;
  }
  const first = info.pages[0];
  const { sourcePath: _source, ...rest } = entries[index];
  const replaced: LibraryEntry = {
    ...(keepSource ? entries[index] : rest),
    id: info.id,
    title: info.title,
    pageCount: info.pages.length,
    ...(first && first.height > 0 ? { aspect: first.width / first.height } : {}),
  };
  await save(
    entries.flatMap((entry, at) =>
      at === index ? [replaced] : entry.id === info.id ? [] : [entry],
    ),
  );
}

export async function forget(id: string): Promise<void> {
  await save(library().filter((entry) => entry.id !== id));
}

/** Pins or unpins document `id` among the recent documents (Electron's Pin and Unpin). */
export async function setPinned(id: string, pinned: boolean): Promise<void> {
  await save(
    library().map((entry) => {
      if (entry.id !== id) return entry;
      const { pinned: _old, ...rest } = entry;
      return pinned ? { ...rest, pinned: true } : rest;
    }),
  );
}

/** Empties the recent documents (File › Recent Documents › Clear Menu). The documents stay in the
 * app's storage, so tabs that show them keep working. */
export async function clearLibrary(): Promise<void> {
  await save([]);
}
