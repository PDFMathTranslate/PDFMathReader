import { signal, Storage, untracked } from 'nsh';
import { Pdf, type PdfInfo, UserData } from 'pdf-native';
import { lineage } from './document-lineage';
import type { RecentEntry } from './storage/recents';
import { electronRecents } from './storage/recents-native';

export interface LibraryEntry {
  id: string;
  recentId?: string;
  /** The SHA-256 of the file when this app's copy was made from it, or wrote it. */
  fileHash?: string;
  /** Pages were edited here, so the copy is no longer the file at `sourcePath`. */
  edited?: boolean;
  /** Electron's thumbnail, for a document this app has no copy of yet. */
  cover?: string;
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
/** Set in Storage once this app's earlier documents were added to Electron's recents. */
const MOVED_KEY = 'recents-moved-to-electron';
/** Electron's `maxUnpinnedRecents`: pinned documents all stay, the unpinned ones up to ten. */
export const MAX_UNPINNED = 10;

export const library = signal<LibraryEntry[]>([]);

/** The start of the id of an entry only the Electron app has opened so far; the rest is its id
 * there. Opening it makes this app's copy. */
export const RECENT_PREFIX = 'recent:';

/** This app's own record of its documents; `library` joins it with Electron's recent documents. */
let own: LibraryEntry[] = [];
let shared: RecentEntry[] = [];
let sharedModified: number | null | undefined;
/** Changes when Electron's recent documents were read again. */
const sharedTick = signal(0);
/** Why Electron's recent documents could not be read or changed; the file stays as it is. */
export const recentsError = signal<string | null>(null);

/** Electron's id of document `libraryId`, `null` for one that is not among its recents. */
export function recentIdOf(libraryId: string): string | null {
  const exact = library().find((entry) => entry.id === libraryId);
  if (exact) return exact.recentId ?? null;
  const ids = new Set(lineage(libraryId));
  return library().find((entry) => entry.recentId && ids.has(entry.id))?.recentId ?? null;
}

export function libraryIdOf(recentId: string): string | null {
  return library().find((entry) => entry.recentId === recentId)?.id ?? null;
}

/** What Electron's recents keep of document `libraryId`: its view, translation and status. */
export function sharedRecent(libraryId: string): RecentEntry | null {
  sharedTick();
  const id = recentIdOf(libraryId);
  return (id && shared.find((entry) => entry.id === id)) || null;
}

/** This app's record of a recent document: by its Electron id, or the copy whose id starts the
 * file's content hash, or the file it was opened from. */
function recordOf(recent: RecentEntry): LibraryEntry | undefined {
  return (
    own.find((entry) => entry.recentId === recent.id) ??
    own.find((entry) => !entry.edited && !!recent.contentHash?.startsWith(entry.id)) ??
    own.find((entry) => !entry.edited && entry.sourcePath === recent.path)
  );
}

/** Electron's recent documents in their order, then those only this app has: documents without a
 * file, each before the first document opened earlier. */
function joined(): LibraryEntry[] {
  const used = new Set<string>();
  const entries = shared.map((recent): LibraryEntry => {
    const record = recordOf(recent);
    if (record && !used.has(record.id)) {
      used.add(record.id);
      const { pinned: _pinned, ...rest } = record;
      return {
        ...rest,
        recentId: recent.id,
        sourcePath: recent.path,
        ...(recent.pinned ? { pinned: true } : {}),
      };
    }
    return {
      id: RECENT_PREFIX + recent.id,
      recentId: recent.id,
      title: (recent.path.split('/').pop() ?? recent.path).replace(/\.(pdf|epub)$/i, ''),
      pageCount: recent.translationStatus?.totalPages ?? 0,
      openedAt: 0,
      sourcePath: recent.path,
      ...(recent.pinned ? { pinned: true } : {}),
      ...(recent.thumbnail ? { cover: recent.thumbnail } : {}),
    };
  });
  for (const entry of own) {
    if (used.has(entry.id) || entry.recentId) continue;
    const at = entries.findIndex(
      (other) =>
        (!!entry.pinned && !other.pinned) ||
        (!!entry.pinned === !!other.pinned &&
          other.openedAt > 0 &&
          other.openedAt < entry.openedAt),
    );
    entries.splice(at < 0 ? entries.length : at, 0, entry);
  }
  return entries;
}

/** Keeps this app's record, its unpinned documents outside Electron's recents up to ten. */
async function save(entries: LibraryEntry[]): Promise<void> {
  let unpinned = 0;
  own = entries.filter((entry) => entry.recentId || entry.pinned || unpinned++ < MAX_UNPINNED);
  library.set(joined());
  const kept = new Set(untracked(library).map((entry) => entry.id));
  own = own.filter((entry) => kept.has(entry.id));
  await Storage.setItem(KEY, JSON.stringify(own));
}

async function readShared(): Promise<void> {
  try {
    const modified = await UserData.modified('recent-documents.json');
    shared = await electronRecents.list();
    sharedModified = modified;
    recentsError.set(null);
  } catch (error) {
    recentsError.set(error instanceof Error ? error.message : String(error));
  }
  sharedTick.update((tick) => tick + 1);
}

/** Changes Electron's recents and reads them back; a refusal is shown and changes nothing. */
async function changeShared<T>(change: () => Promise<T>): Promise<T | undefined> {
  try {
    const result = await change();
    await readShared();
    return result;
  } catch (error) {
    recentsError.set(error instanceof Error ? error.message : String(error));
    return undefined;
  }
}

/** Takes over what the Electron app changed in the recent documents since they were read. */
export async function reloadRecents(): Promise<void> {
  const modified = await UserData.modified('recent-documents.json').catch(() => sharedModified);
  if (modified === sharedModified) return;
  await readShared();
  await save(own);
}

export async function loadLibrary(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  own = saved ? (JSON.parse(saved) as LibraryEntry[]) : [];
  await readShared();
  const left = own.filter((entry) => entry.sourcePath && !entry.recentId && !entry.edited);
  if (left.length && !(await Storage.getItem(MOVED_KEY))) {
    const documents = await Promise.all(
      left.map(async (entry) => ({
        path: entry.sourcePath!,
        pinned: entry.pinned,
        contentHash: (await Pdf.fileHash(entry.sourcePath!).catch(() => null)) ?? undefined,
      })),
    );
    const moved = await changeShared(async () => {
      await electronRecents.adopt(documents);
      return true;
    });
    if (moved) await Storage.setItem(MOVED_KEY, 'true');
  }
  for (const entry of own) {
    const recent = shared.find((each) => recordOf(each) === entry);
    if (recent) entry.recentId = recent.id;
  }
  library.set(joined());
}

/** Puts `info` first among the recent documents, with `sourcePath` when it was opened from a
 * file (else the path it was opened from before, if any). */
export async function remember(info: PdfInfo, sourcePath?: string): Promise<void> {
  const previous = own.find((other) => other.id === info.id);
  const path = sourcePath ?? (previous?.edited ? undefined : previous?.sourcePath);
  const first = info.pages[0];
  const entry: LibraryEntry = {
    id: info.id,
    title: info.title,
    pageCount: info.pages.length,
    openedAt: Date.now(),
    ...(first && first.height > 0 ? { aspect: first.width / first.height } : {}),
    ...(path ? { sourcePath: path } : {}),
    ...(previous?.pinned ? { pinned: true } : {}),
    ...(previous?.fileHash ? { fileHash: previous.fileHash } : {}),
    ...(previous?.edited && !sourcePath ? { edited: true } : {}),
  };
  if (path) {
    const contentHash = (await Pdf.fileHash(path).catch(() => null)) ?? undefined;
    const recent = await changeShared(() => electronRecents.remember(path, contentHash));
    if (recent) entry.recentId = recent.id;
    if (contentHash) entry.fileHash = contentHash;
  }
  await save([
    entry,
    ...own.filter(
      (other) => other.id !== info.id && !(entry.recentId && other.recentId === entry.recentId),
    ),
  ]);
}

/** Notes the hash of a recent document's file after this app rewrote it, so that the copy `id` is
 * known to be the same document. */
export async function noteFileHash(recentId: string, id: string, hash: string): Promise<void> {
  await changeShared(() => electronRecents.setContentHash(recentId, hash));
  await save(own.map((entry) => (entry.id === id ? { ...entry, fileHash: hash } : entry)));
}

/** Whether this app's copy `id` still is the file at `path`. */
export async function copyIsCurrent(id: string, path: string): Promise<boolean> {
  const hash = own.find((entry) => entry.id === id)?.fileHash;
  return !!hash && (await Pdf.fileHash(path).catch(() => null)) === hash;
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
  const entries = own;
  const index = oldId ? entries.findIndex((entry) => entry.id === oldId) : -1;
  if (index < 0) {
    await remember(info);
    return;
  }
  const first = info.pages[0];
  const { sourcePath: _source, recentId: _recent, fileHash: _hash, ...rest } = entries[index];
  const replaced: LibraryEntry = {
    ...(keepSource ? entries[index] : { ...rest, edited: true }),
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
  const recentId = untracked(library).find((entry) => entry.id === id)?.recentId;
  if (recentId && shared.some((entry) => entry.id === recentId))
    await changeShared(() => electronRecents.remove(recentId));
  await save(own.filter((entry) => entry.id !== id && (!recentId || entry.recentId !== recentId)));
}

/** Pins or unpins document `id` among the recent documents (Electron's Pin and Unpin). */
export async function setPinned(id: string, pinned: boolean): Promise<void> {
  const recentId = untracked(library).find((entry) => entry.id === id)?.recentId;
  if (recentId) await changeShared(() => electronRecents.setPinned(recentId, pinned));
  await save(
    own.map((entry) => {
      if (entry.id !== id) return entry;
      const { pinned: _old, ...rest } = entry;
      return pinned ? { ...rest, pinned: true } : rest;
    }),
  );
}

/** Empties the recent documents but for the pinned ones, as Electron does (File › Recent Documents
 * › Clear Menu). The documents stay in the app's storage, so tabs that show them keep working. */
export async function clearLibrary(): Promise<void> {
  if (shared.length) await changeShared(() => electronRecents.clear());
  const kept = new Set(shared.map((entry) => entry.id));
  await save(own.filter((entry) => (entry.recentId ? kept.has(entry.recentId) : entry.pinned)));
}
