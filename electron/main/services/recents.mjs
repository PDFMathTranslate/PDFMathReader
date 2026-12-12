import { open, readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { dirname, basename } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { CROP_MAX } from '../../../shared/reader/crop-geometry.mjs';
const contentHashPattern = /^[a-f0-9]{64}$/;
async function fileHash(path) {
  try {
    const file = await open(path, 'r');
    try {
      // Hashing overlaps PDF parsing and painting. Reuse one buffer even for
      // large books and legacy entries that need a content hash backfilled.
      const chunk = Buffer.allocUnsafe(1024 * 1024);
      const hash = createHash('sha256');
      for (;;) {
        const { bytesRead } = await file.read(chunk);
        if (!bytesRead) return hash.digest('hex');
        hash.update(chunk.subarray(0, bytesRead));
      }
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}
const maxThumbnailLength = 200000;
const maxUnpinnedRecents = 10;
const pngDataURL = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const readingViewFields = [
  'page',
  'offsetX',
  'offsetY',
  'zoom',
  'fit',
  'direction',
  'columns',
  'sidebar',
  'showTranslations',
];
const readingViewCropFields = ['cropX', 'cropY', 'cropLeft', 'cropRight', 'cropTop', 'cropBottom'];
const translationStatusFields = [
  'totalPages',
  'completedPages',
  'partialPages',
  'failedPages',
  'engine',
  'language',
  'updatedAt',
];
const translationEngines = new Set(['pdf_inspector', 'pdf_math_fast', 'pdf_math_precise']);
const translationServiceId = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
function validateThumbnail(thumbnail) {
  if (
    typeof thumbnail !== 'string' ||
    thumbnail.length > maxThumbnailLength ||
    !pngDataURL.test(thumbnail)
  )
    throw Error('Invalid recent document thumbnail.');
  return thumbnail;
}
function storedThumbnail(thumbnail) {
  try {
    return validateThumbnail(thumbnail);
  } catch {
    return undefined;
  }
}
export function validateReadingView(view) {
  if (!view || typeof view !== 'object' || Array.isArray(view))
    throw Error('Invalid recent document view.');
  const keys = Reflect.ownKeys(view);
  if (
    keys.length !==
      readingViewFields.length +
        ['sidebarMode', ...readingViewCropFields].filter((key) => Object.hasOwn(view, key))
          .length ||
    readingViewFields.some((key) => !Object.hasOwn(view, key))
  )
    throw Error('Invalid recent document view.');
  if (!Number.isInteger(view.page) || view.page < 1 || view.page > 1000000)
    throw Error('Invalid recent document view.');
  if (
    !Number.isFinite(view.offsetX) ||
    view.offsetX < -16 ||
    view.offsetX > 16 ||
    !Number.isFinite(view.offsetY) ||
    view.offsetY < -16 ||
    view.offsetY > 16
  )
    throw Error('Invalid recent document view.');
  if (!Number.isFinite(view.zoom) || view.zoom < 0.1 || view.zoom > 4)
    throw Error('Invalid recent document view.');
  if (
    !['width', 'height', 'manual'].includes(view.fit) ||
    !['vertical', 'horizontal'].includes(view.direction) ||
    ![1, 2, 4].includes(view.columns) ||
    typeof view.sidebar !== 'boolean' ||
    typeof view.showTranslations !== 'boolean'
  )
    throw Error('Invalid recent document view.');
  if (
    Object.hasOwn(view, 'sidebarMode') &&
    !['thumbnails', 'outline', 'annotations'].includes(view.sidebarMode)
  )
    throw Error('Invalid recent document sidebar mode.');
  for (const key of readingViewCropFields)
    if (
      Object.hasOwn(view, key) &&
      (!Number.isFinite(view[key]) || view[key] < 0 || view[key] > CROP_MAX)
    )
      throw Error('Invalid page crop.');
  if (
    (Object.hasOwn(view, 'cropLeft') || Object.hasOwn(view, 'cropRight')) &&
    (view.cropLeft || 0) + (view.cropRight || 0) > CROP_MAX
  )
    throw Error('Invalid page crop.');
  if (
    (Object.hasOwn(view, 'cropTop') || Object.hasOwn(view, 'cropBottom')) &&
    (view.cropTop || 0) + (view.cropBottom || 0) > CROP_MAX
  )
    throw Error('Invalid page crop.');
  return {
    ...Object.fromEntries(
      readingViewCropFields
        .filter((key) => Object.hasOwn(view, key))
        .map((key) => [key, view[key]]),
    ),
    ...(Object.hasOwn(view, 'sidebarMode') ? { sidebarMode: view.sidebarMode } : {}),
    page: view.page,
    offsetX: view.offsetX,
    offsetY: view.offsetY,
    zoom: view.zoom,
    fit: view.fit,
    direction: view.direction,
    columns: view.columns,
    sidebar: view.sidebar,
    showTranslations: view.showTranslations,
  };
}
function storedReadingView(view) {
  try {
    return validateReadingView(view);
  } catch {
    return undefined;
  }
}
function cloneReadingView(view) {
  return view === undefined ? undefined : { ...view };
}
export function validateTranslationStatus(status) {
  if (!status || typeof status !== 'object' || Array.isArray(status))
    throw Error('Invalid recent document translation status.');
  const keys = Reflect.ownKeys(status);
  if (
    keys.length !== translationStatusFields.length ||
    translationStatusFields.some((key) => !Object.hasOwn(status, key))
  )
    throw Error('Invalid recent document translation status.');
  if (
    !Number.isInteger(status.totalPages) ||
    status.totalPages < 0 ||
    !Number.isInteger(status.completedPages) ||
    status.completedPages < 0 ||
    status.completedPages > status.totalPages ||
    !Number.isInteger(status.partialPages) ||
    status.partialPages < 0 ||
    status.partialPages > status.totalPages ||
    !Number.isInteger(status.failedPages) ||
    status.failedPages < 0 ||
    status.failedPages > status.totalPages ||
    status.completedPages + status.partialPages + status.failedPages > status.totalPages
  )
    throw Error('Invalid recent document translation status.');
  if (
    !translationEngines.has(status.engine) ||
    typeof status.language !== 'string' ||
    status.language.length > 100 ||
    !Number.isFinite(status.updatedAt)
  )
    throw Error('Invalid recent document translation status.');
  return {
    totalPages: status.totalPages,
    completedPages: status.completedPages,
    partialPages: status.partialPages,
    failedPages: status.failedPages,
    engine: status.engine,
    language: status.language,
    updatedAt: status.updatedAt,
  };
}
function storedTranslationStatus(status) {
  try {
    return validateTranslationStatus(status);
  } catch {
    return undefined;
  }
}
function cloneTranslationStatus(status) {
  return status === undefined ? undefined : { ...status };
}
// The kernel and service a document was last read with; it reopens with them.
export function validateTranslationChoice(choice) {
  if (
    !choice ||
    typeof choice !== 'object' ||
    Array.isArray(choice) ||
    Reflect.ownKeys(choice).length !== 2 ||
    !translationEngines.has(choice.engine) ||
    typeof choice.service !== 'string' ||
    !translationServiceId.test(choice.service)
  )
    throw Error('Invalid recent document translation choice.');
  return { engine: choice.engine, service: choice.service };
}
function storedTranslationChoice(choice) {
  try {
    return validateTranslationChoice(choice);
  } catch {
    return undefined;
  }
}
function cloneTranslationChoice(choice) {
  return choice === undefined ? undefined : { ...choice };
}
function normalizeEntries(entries) {
  const pinned = [],
    unpinned = [];
  for (const entry of entries) (entry.pinned ? pinned : unpinned).push(entry);
  return [...pinned, ...unpinned.slice(0, maxUnpinnedRecents)];
}
function listedEntry(entry) {
  const result = {
    id: entry.id,
    name: basename(entry.path),
    thumbnail: entry.thumbnail,
    pinned: entry.pinned === true,
  };
  if (entry.view !== undefined) result.view = cloneReadingView(entry.view);
  if (entry.translationStatus !== undefined)
    result.translationStatus = cloneTranslationStatus(entry.translationStatus);
  if (entry.translation !== undefined)
    result.translation = cloneTranslationChoice(entry.translation);
  return result;
}
export async function createRecents(path) {
  let entries = [];
  try {
    const stored = JSON.parse(await readFile(path, 'utf8'));
    entries = normalizeEntries(
      (Array.isArray(stored) ? stored : [])
        .filter((e) => e && typeof e.id === 'string' && typeof e.path === 'string')
        .map((e) => {
          const entry = { id: e.id, path: e.path, pinned: e.pinned === true },
            thumbnail = storedThumbnail(e.thumbnail),
            view = storedReadingView(e.view),
            translationStatus = storedTranslationStatus(e.translationStatus),
            translation = storedTranslationChoice(e.translation);
          if (contentHashPattern.test(e.contentHash)) entry.contentHash = e.contentHash;
          if (thumbnail !== undefined) entry.thumbnail = thumbnail;
          if (view !== undefined) entry.view = view;
          if (translationStatus !== undefined) entry.translationStatus = translationStatus;
          if (translation !== undefined) entry.translation = translation;
          return entry;
        }),
    );
  } catch {}
  let writes = Promise.resolve();
  const prepared = new Set();
  function persist() {
    const data = JSON.stringify(entries);
    writes = writes
      .catch(() => {})
      .then(async () => {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(path + '.tmp', data);
        await rename(path + '.tmp', path);
      });
    return writes;
  }
  return {
    list: () => entries.map(listedEntry),
    path: (id) => entries.find((e) => e.id === id)?.path,
    // The companion backend can add an imported PDF while this process is
    // running. Merge those durable entries before resolving a Handoff ID.
    async refresh() {
      await writes;
      let stored;
      try {
        stored = JSON.parse(await readFile(path, 'utf8'));
      } catch {
        return entries.map(listedEntry);
      }
      if (!Array.isArray(stored)) return entries.map(listedEntry);
      const knownIDs = new Set(entries.map((entry) => entry.id));
      const knownPaths = new Set(entries.map((entry) => entry.path));
      const additions = stored
        .filter(
          (entry) =>
            entry &&
            typeof entry.id === 'string' &&
            typeof entry.path === 'string' &&
            !knownIDs.has(entry.id) &&
            !knownPaths.has(entry.path),
        )
        .map((entry) => ({ id: entry.id, path: entry.path, pinned: entry.pinned === true }));
      if (additions.length) entries = normalizeEntries([...additions, ...entries]);
      return entries.map(listedEntry);
    },
    prepare(file) {
      if (typeof file !== 'string' || !file) throw Error('Invalid recent document path.');
      const existing = entries.find((entry) => entry.path === file);
      if (existing) return { id: existing.id, created: false };
      const id = randomUUID();
      entries = normalizeEntries([{ id, path: file, pinned: false }, ...entries]);
      prepared.add(id);
      return { id, created: true };
    },
    async persistPrepared(id) {
      if (!prepared.has(id)) return this.list();
      await persist();
      return this.list();
    },
    discardPrepared(id) {
      if (!prepared.delete(id)) return this.list();
      entries = entries.filter((entry) => entry.id !== id);
      return this.list();
    },
    async discardPreparedAndPersist(id) {
      const result = this.discardPrepared(id);
      await persist();
      return result;
    },
    async remember(file, thumbnail) {
      const contentHash = await fileHash(file);
      // Backfill old path-only history while the original file is accessible.
      if (contentHash)
        for (const item of entries)
          if (!item.contentHash)
            item.contentHash = item.path === file ? contentHash : await fileHash(item.path);
      const samePath = entries.find((e) => e.path === file);
      const sameContent = contentHash && entries.find((e) => e.contentHash === contentHash);
      const current = sameContent || samePath;
      const unchanged =
        !samePath?.contentHash || !contentHash || samePath.contentHash === contentHash;
      const cached = sameContent || (unchanged ? samePath : undefined);
      const entry = {
        id: current?.id || randomUUID(),
        path: file,
        pinned: current?.pinned === true,
        ...(contentHash ? { contentHash } : {}),
      };
      if (thumbnail === undefined) {
        if (cached?.thumbnail !== undefined) entry.thumbnail = cached.thumbnail;
      } else entry.thumbnail = validateThumbnail(thumbnail);
      if (cached?.view !== undefined) entry.view = cloneReadingView(cached.view);
      if (cached?.translationStatus !== undefined)
        entry.translationStatus = cloneTranslationStatus(cached.translationStatus);
      if (cached?.translation !== undefined)
        entry.translation = cloneTranslationChoice(cached.translation);
      entries = normalizeEntries([
        entry,
        ...entries.filter((e) => e.path !== file && e.id !== entry.id),
      ]);
      prepared.delete(entry.id);
      await persist();
      return this.list();
    },
    async setThumbnail(id, thumbnail) {
      const entry = entries.find((e) => e.id === id);
      if (!entry) throw Error('Document no longer in history.');
      entry.thumbnail = validateThumbnail(thumbnail);
      await persist();
      return this.list();
    },
    async setView(id, view) {
      const validated = validateReadingView(view),
        entry = entries.find((e) => e.id === id);
      if (!entry) return this.list();
      entry.view = validated;
      await persist();
      return this.list();
    },
    async setTranslationStatus(id, status) {
      const validated = validateTranslationStatus(status),
        entry = entries.find((e) => e.id === id);
      if (!entry) return this.list();
      entry.translationStatus = validated;
      await persist();
      return this.list();
    },
    async setViewAndTranslationStatus(id, view, status) {
      const validatedView = validateReadingView(view),
        validatedStatus = validateTranslationStatus(status),
        entry = entries.find((e) => e.id === id);
      if (!entry) return this.list();
      entry.view = validatedView;
      entry.translationStatus = validatedStatus;
      await persist();
      return this.list();
    },
    async clearTranslationStatus(id) {
      const entry = entries.find((e) => e.id === id);
      if (!entry) return this.list();
      delete entry.translationStatus;
      await persist();
      return this.list();
    },
    async setTranslation(id, choice) {
      const validated = validateTranslationChoice(choice),
        entry = entries.find((e) => e.id === id);
      if (!entry) return this.list();
      if (
        entry.translation?.engine === validated.engine &&
        entry.translation?.service === validated.service
      )
        return this.list();
      entry.translation = validated;
      await persist();
      return this.list();
    },
    async setPinned(id, pinned) {
      if (typeof pinned !== 'boolean') throw Error('Invalid recent document pinned state.');
      const entry = entries.find((e) => e.id === id);
      if (!entry) return this.list();
      entry.pinned = pinned;
      entries = normalizeEntries(entries);
      await persist();
      return this.list();
    },
    async remove(id) {
      const index = entries.findIndex((e) => e.id === id);
      if (index < 0) throw Error('Document no longer in history.');
      entries.splice(index, 1);
      await persist();
      return this.list();
    },
    async clear() {
      entries = entries.filter((entry) => entry.pinned);
      await persist();
      return this.list();
    },
    flush: () => writes,
  };
}
