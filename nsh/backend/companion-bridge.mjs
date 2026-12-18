// Lets PDFMathReader on iPhone and iPad read and annotate the NSH app's documents through
// Electron's companion document store (`server/documents/companion-document-store.mjs`). That
// store reads Electron's files: a recent-documents list naming each PDF in place, and annotation
// and quick-link sidecars named by the SHA-256 of the document id, with pages counted from 1. The
// NSH app keeps its documents in a content-addressed library, its annotations by library id and its
// quick links in its own storage, pages counted from 0, so this bridge keeps Electron's files under
// `<data-dir>/companion/` from what the app sends (`push`), and reports what a device changed there
// (`changes`) until the app has taken it over (`adopted`).
//
// A document keeps one companion id: its library id when it was first shared, a device import's
// own id, and the same id when a device's edit makes the app import the PDF again under a new
// library id. `bridge.json` maps each companion id to the library id and to the PDF and sidecars
// as the app last wrote or took them over, so a change made by a device is never overwritten.
import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

const IDENTIFIER = /^[A-Za-z0-9._~-]{1,256}$/;
const TRANSFER_KEY = 'PDFMathReaderTransfer';
const TRANSFER_MARKER_KEY = 'PDFMathReaderTransferMetadata';
const TRANSFER_MARKER = 'PDFMathReaderTransferMetadata:v1';

const digest = (value) => createHash('sha256').update(value).digest('hex');

/** Where the bridge and Electron's store keep their files under the app's data directory. */
export function bridgePaths(dataDir) {
  const dir = join(dataDir, 'companion');
  return {
    dir,
    recentsPath: join(dir, 'recent-documents.json'),
    annotationsRoot: join(dir, 'annotations'),
    quickLinksRoot: join(dir, 'quick-links'),
    filesRoot: join(dir, 'files'),
    mapPath: join(dir, 'bridge.json'),
    statePath: join(dataDir, 'companion-documents.json'),
    importsRoot: join(dataDir, 'companion-imports'),
  };
}

async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

async function readJSON(path, fallback) {
  const text = await readText(path);
  if (text === undefined) return fallback;
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

async function writeAtomically(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, data, { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** A file name for `title`: the characters a file system takes, ending in `.pdf`. */
function fileName(title) {
  const base = String(title || 'Document')
    .replace(/\.pdf$/i, '')
    .replace(/[/\\:\u0000-\u001f\u007f]/g, ' ')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 120);
  return `${base || 'Document'}.pdf`;
}

const isRect = (rect) =>
  !!rect &&
  ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(rect[key]) && rect[key] >= 0) &&
  rect.width > 0 &&
  rect.height > 0;

/** An NSH annotation (page from 0) as Electron keeps it (page from 1), or `null` for one Electron's
 * store would refuse, which would make it refuse the document's whole list. */
export function toElectronAnnotation(item) {
  if (!item || typeof item.id !== 'string' || !Number.isSafeInteger(item.page) || item.page < 0)
    return null;
  if (!['highlight', 'comment'].includes(item.kind)) return null;
  const rects = Array.isArray(item.rects) ? item.rects.filter(isRect).slice(0, 256) : [];
  if (!rects.length || !/^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(item.color ?? '')) return null;
  const createdAt = Number.isFinite(Date.parse(item.createdAt))
    ? item.createdAt
    : new Date().toISOString();
  return {
    ...item,
    page: item.page + 1,
    origin: item.origin === 'translation' ? 'translation' : 'source',
    text: typeof item.text === 'string' ? item.text : '',
    comment: typeof item.comment === 'string' ? item.comment : '',
    rects,
    createdAt,
  };
}

/** An Electron annotation (page from 1) as the NSH app keeps it (page from 0). */
export function toNshAnnotation(item) {
  const { nativeRef: _nativeRef, ...rest } = item;
  return {
    ...rest,
    page: item.page - 1,
    comment: typeof item.comment === 'string' ? item.comment : '',
    modifiedAt: item.modifiedAt ?? item.createdAt,
  };
}

const shiftLink = (link, by) => ({
  ...link,
  origin: { ...link.origin, page: link.origin.page + by },
  result: { ...link.result, page: link.result.page + by },
});

const validLink = (link, minimum) =>
  !!link &&
  typeof link.id === 'string' &&
  ['origin', 'result'].every(
    (side) =>
      Number.isInteger(link[side]?.page) &&
      link[side].page >= minimum &&
      ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(link[side].box?.[key])),
  );

/** NSH quick links (pages from 0) as Electron keeps them (pages from 1), and back. */
export const toElectronLinks = (links) =>
  (Array.isArray(links) ? links : [])
    .filter((link) => validLink(link, 0))
    .map((link) => shiftLink(link, 1));
export const toNshLinks = (links) =>
  (Array.isArray(links) ? links : [])
    .filter((link) => validLink(link, 1))
    .map((link) => shiftLink(link, -1));

/** The annotations and quick links a PDF carries as Electron's transfer metadata (a device's
 * import), else `undefined`. */
async function transferMetadata(path) {
  try {
    const { PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } = await import('pdf-lib');
    const pdf = await PDFDocument.load(await readFile(path), { updateMetadata: false });
    const text = (dict, key) =>
      dict?.lookupMaybe(PDFName.of(key), PDFString, PDFHexString)?.decodeText() || '';
    const info = pdf.context.lookupMaybe(pdf.context.trailerInfo.Info, PDFDict);
    let value = text(info, TRANSFER_KEY);
    if (!value)
      for (const page of pdf.getPages()) {
        const annots = page.node.Annots();
        for (let index = 0; !value && annots && index < annots.size(); index++) {
          const dict = annots.lookupMaybe(index, PDFDict);
          if (text(dict, TRANSFER_MARKER_KEY) === TRANSFER_MARKER) value = text(dict, TRANSFER_KEY);
        }
      }
    const payload = value ? JSON.parse(value) : undefined;
    return payload?.version === 1 ? payload : undefined;
  } catch {
    return undefined;
  }
}

function annotationsOf(sidecar) {
  const list = Array.isArray(sidecar) ? sidecar : sidecar?.annotations;
  return Array.isArray(list)
    ? list
        .filter((item) => item && Number.isSafeInteger(item.page) && item.page >= 1)
        .map(toNshAnnotation)
    : [];
}

/** The bridge over `dataDir`'s files. */
export async function createBridge(dataDir) {
  const paths = bridgePaths(dataDir);
  let map = await readJSON(paths.mapPath, null);
  if (!map || map.version !== 1 || typeof map.documents !== 'object')
    map = { version: 1, documents: {} };
  /** SHA-256 of each PDF by path, kept while its size and modification time stay. */
  const hashes = new Map();

  const saveMap = () => writeAtomically(paths.mapPath, JSON.stringify(map));
  const sidecar = (root, id) => join(root, `${digest(Buffer.from(id, 'utf8'))}.json`);
  const sidecarDigest = async (root, id) => {
    const text = await readText(sidecar(root, id));
    return text === undefined ? null : digest(text);
  };

  async function fileHash(path) {
    let info;
    try {
      info = await stat(path);
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
    const known = hashes.get(path);
    if (known && known.size === info.size && known.mtimeMs === info.mtimeMs) return known.sha256;
    const sha256 = digest(await readFile(path));
    hashes.set(path, { size: info.size, mtimeMs: info.mtimeMs, sha256 });
    return sha256;
  }

  /** The device sessions the store holds, by companion id. */
  async function deviceLocks() {
    const state = await readJSON(paths.statePath, {});
    const locks = new Map();
    for (const [id, document] of Object.entries(state?.documents ?? {}))
      if (document?.lock && document.lock.deviceID !== 'desktop') locks.set(id, document.lock);
    return locks;
  }

  /** The companion id of library document `nshId`. `lineage` lists the library ids that are the
   * same recent document, the first one first (a page edit saves a new library document, which
   * Electron writes into the same file): the document keeps the id one of them has, else takes
   * `recentId`, the one Electron shares it by. */
  function companionId(nshId, lineage = [], recentId) {
    for (const candidate of [nshId, ...[...lineage].reverse()]) {
      const found = Object.entries(map.documents).find(([, entry]) => entry.nshId === candidate);
      if (found) return found[0];
    }
    return recentId ?? lineage[0] ?? nshId;
  }

  /** Whether a device changed `id`'s files since the app wrote or took them over. */
  async function changedByDevice(id, entry, path) {
    if (!entry) return false;
    const [pdf, annotations, quickLinks] = await Promise.all([
      fileHash(path),
      sidecarDigest(paths.annotationsRoot, id),
      sidecarDigest(paths.quickLinksRoot, id),
    ]);
    return {
      pdf: !!pdf && pdf !== entry.sha256,
      annotations: annotations !== (entry.annotations ?? null),
      quickLinks: quickLinks !== (entry.quickLinks ?? null),
    };
  }

  /** Writes Electron's files for the app's documents: `documents` is the library, newest first,
   * each `{ nshId, recentId?, lineage?, title, path, pinned, openedAt, view?, annotations, quickLinks }`
   * (the app's own shapes). A document a device holds, or changed and the app has not taken over,
   * keeps its files. Resolves with each library id's companion id. */
  async function push(documents) {
    const locks = await deviceLocks();
    const recents = (await readJSON(paths.recentsPath, [])) || [];
    const ids = {};
    const entries = [];
    for (const document of documents) {
      let id = companionId(document.nshId, document.lineage, document.recentId);
      if (Object.values(ids).includes(id)) id = document.nshId;
      if (!IDENTIFIER.test(id) || typeof document.path !== 'string') continue;
      ids[document.nshId] = id;
      let entry = map.documents[id];
      const folder = join(paths.filesRoot, id);
      const previous = recents.find((item) => item.id === id);
      const name = fileName(document.title);
      let path =
        previous?.path &&
        (dirname(previous.path) === folder || dirname(previous.path) === paths.importsRoot)
          ? previous.path
          : join(folder, name);
      const changed = await changedByDevice(id, entry, path);
      const held =
        locks.has(id) || (changed && (changed.pdf || changed.annotations || changed.quickLinks));
      if (!held) {
        if (!entry || entry.nshId !== document.nshId || !(await fileHash(path))) {
          await rm(folder, { recursive: true, force: true });
          await mkdir(folder, { recursive: true });
          path = join(folder, name);
          await link(document.path, path).catch(() => copyFile(document.path, path));
          entry = { nshId: document.nshId, sha256: await fileHash(path) };
        }
        const annotations = (Array.isArray(document.annotations) ? document.annotations : [])
          .map(toElectronAnnotation)
          .filter(Boolean);
        const annotationsPath = sidecar(paths.annotationsRoot, id);
        const current = await readJSON(annotationsPath, null);
        if (JSON.stringify(current?.annotations ?? null) !== JSON.stringify(annotations)) {
          const text = JSON.stringify({
            version: 1,
            key: id,
            annotations,
            nativeRefs: [],
            updatedAt: new Date().toISOString(),
          });
          await writeAtomically(annotationsPath, text);
        }
        const links = toElectronLinks(document.quickLinks);
        const linksPath = sidecar(paths.quickLinksRoot, id);
        if ((await readText(linksPath)) !== JSON.stringify(links))
          await writeAtomically(linksPath, JSON.stringify(links));
        entry = {
          ...entry,
          annotations: await sidecarDigest(paths.annotationsRoot, id),
          quickLinks: await sidecarDigest(paths.quickLinksRoot, id),
        };
        map.documents[id] = entry;
      }
      entries.push({
        ...(previous ?? {}),
        id,
        path,
        pinned: document.pinned === true,
        lastOpened: new Date(document.openedAt || Date.now()).toISOString(),
        ...(document.view ? { view: document.view } : {}),
      });
    }
    const latest = (await readJSON(paths.recentsPath, [])) || [];
    for (const item of latest)
      if (!map.documents[item.id] && !entries.some((entry) => entry.id === item.id))
        entries.push(item);
    if (JSON.stringify(latest) !== JSON.stringify(entries))
      await writeAtomically(paths.recentsPath, JSON.stringify(entries));
    await saveMap();
    return ids;
  }

  /** What devices changed that the app has not taken over: documents they imported (`nshId`
   * `null`) and documents whose PDF (`pdf`), annotations or quick links they changed, in the
   * app's shapes. Documents a device still holds wait until it lets go; `only` limits it to some. */
  async function changes(only) {
    const locks = await deviceLocks();
    const recents = (await readJSON(paths.recentsPath, [])) || [];
    const found = [];
    for (const item of recents) {
      if (!item || typeof item.id !== 'string' || typeof item.path !== 'string') continue;
      if (only && !only.includes(item.id)) continue;
      if (locks.has(item.id)) continue;
      const entry = map.documents[item.id];
      const title = basename(item.path).replace(/\.pdf$/i, '');
      if (!entry) {
        if (!(await fileHash(item.path))) continue;
        const transfer = await transferMetadata(item.path);
        found.push({
          id: item.id,
          nshId: null,
          title,
          path: item.path,
          pdf: true,
          annotations: annotationsOf(transfer?.annotations),
          quickLinks: toNshLinks(transfer?.quickLinks),
        });
        continue;
      }
      const changed = await changedByDevice(item.id, entry, item.path);
      if (!changed.pdf && !changed.annotations && !changed.quickLinks) continue;
      found.push({
        id: item.id,
        nshId: entry.nshId,
        title,
        path: item.path,
        pdf: changed.pdf,
        ...(changed.annotations
          ? {
              annotations: annotationsOf(
                await readJSON(sidecar(paths.annotationsRoot, item.id), []),
              ),
            }
          : {}),
        ...(changed.quickLinks
          ? { quickLinks: toNshLinks(await readJSON(sidecar(paths.quickLinksRoot, item.id), [])) }
          : {}),
      });
    }
    return found;
  }

  /** The app took over `id`'s files as library document `nshId`. */
  async function adopted(id, nshId) {
    if (!IDENTIFIER.test(id)) return;
    const recents = (await readJSON(paths.recentsPath, [])) || [];
    const item = recents.find((entry) => entry.id === id);
    map.documents[id] = {
      nshId,
      sha256: item ? await fileHash(item.path) : null,
      annotations: await sidecarDigest(paths.annotationsRoot, id),
      quickLinks: await sidecarDigest(paths.quickLinksRoot, id),
    };
    await saveMap();
  }

  return {
    paths,
    documentsOptions: {
      recentsPath: paths.recentsPath,
      annotationsRoot: paths.annotationsRoot,
      quickLinksRoot: paths.quickLinksRoot,
      statePath: paths.statePath,
      importsRoot: paths.importsRoot,
    },
    companionId,
    push,
    changes,
    adopted,
  };
}
