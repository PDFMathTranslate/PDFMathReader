// The annotations of documents among the Electron app's recent ones, for the NSH app. Electron's
// own store (`electron/main/services/annotations.mjs`) writes them, so the sidecar, the colour
// counts in `annotation-settings.json`, the annotated copy beside the sidecar and the document's
// own file come out as they do there. Each save starts from the sidecar as it is now: only the
// annotations the app changed are changed in it.
import { createHash, randomUUID } from 'node:crypto';
import { open, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import express from 'express';
import {
  createAnnotationStore,
  embedAnnotations,
  validateAnnotations,
} from '../../electron/main/services/annotations.mjs';
import { replaceFile } from '../../runtime/node/atomic-file.mjs';

const failure = (status, message) => Object.assign(Error(message), { status });
const isMissing = (error) => error?.code === 'ENOENT';

async function replaceBytes(path, bytes) {
  const { mode } = await stat(path);
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    const file = await open(temporary, 'wx', mode & 0o777);
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    await replaceFile(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

/** The annotations under `root`, Electron's data directory. */
export function createSharedAnnotations({ root }) {
  let queue = Promise.resolve();
  const serial = (task) => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };

  async function pathOf(recentId) {
    const recents = JSON.parse(await readFile(join(root, 'recent-documents.json'), 'utf8'));
    const entry = Array.isArray(recents) && recents.find((item) => item?.id === recentId);
    if (typeof entry?.path !== 'string') throw failure(404, 'Document no longer in history.');
    return entry.path;
  }

  /** The sidecar's contents. Electron reads a damaged one as empty and replaces it; here that is
   * an error, so it stays. */
  async function stateOf(store, key) {
    let text;
    try {
      text = await readFile(store.metadataPath(key), 'utf8');
    } catch (error) {
      if (isMissing(error)) return { annotations: [], nativeRefs: [] };
      throw error;
    }
    try {
      const record = JSON.parse(text);
      if (Array.isArray(record))
        return { annotations: validateAnnotations(record), nativeRefs: [] };
      if (record?.key !== key) throw Error('Another document’s annotations.');
      return {
        annotations: validateAnnotations(record.annotations),
        nativeRefs: record.nativeRefs || [],
      };
    } catch {
      throw failure(409, 'The saved annotations are damaged. They were left as they are.');
    }
  }

  /** Saves with the document's file; when that cannot be rewritten the sidecar is saved alone,
   * and `warning` says why. */
  async function store(annotationStore, key, path, annotations, nativeRefs) {
    const value = { key, annotations, nativeRefs };
    let warning;
    try {
      await annotationStore.save(value, { path, reliable: true });
    } catch (error) {
      await annotationStore.save(value, {}).catch(() => {
        throw error;
      });
      warning = error.message;
    }
    const bytes = await readFile(path).catch(() => null);
    return {
      ...(await stateOf(annotationStore, key)),
      hash: bytes && createHash('sha256').update(bytes).digest('hex'),
      ...(warning ? { warning } : {}),
    };
  }

  const open = () => createAnnotationStore(join(root, 'annotations'));

  return {
    save: ({ recentId, upsert = [], remove = [], nativeRefs = [] }) =>
      serial(async () => {
        const path = await pathOf(recentId);
        const annotationStore = await open();
        const current = await stateOf(annotationStore, recentId);
        const changed = new Map(upsert.map((item) => [item.id, item]));
        const removed = new Set(remove);
        const annotations = current.annotations
          .filter((item) => !removed.has(item.id))
          .map((item) => {
            const next = changed.get(item.id);
            changed.delete(item.id);
            return next ?? item;
          });
        return store(
          annotationStore,
          recentId,
          path,
          [...annotations, ...changed.values()],
          [...new Set([...current.nativeRefs, ...nativeRefs])],
        );
      }),
    /** Page edits: `file` becomes the document, with `annotations` as its only ones. */
    replace: ({ recentId, file, annotations }) =>
      serial(async () => {
        const path = await pathOf(recentId);
        const annotationStore = await open();
        await stateOf(annotationStore, recentId);
        const bytes = await embedAnnotations(await readFile(file), annotations);
        if (!bytes) throw failure(409, 'An encrypted document cannot be edited.');
        await replaceBytes(path, bytes);
        return store(annotationStore, recentId, path, annotations, []);
      }),
  };
}

export function registerSharedAnnotationRoutes(app, options) {
  const annotations = createSharedAnnotations(options);
  for (const action of ['save', 'replace'])
    app.post(`/api/annotations/${action}`, express.json({ limit: '64mb' }), async (req, res) => {
      try {
        res.json(await annotations[action](req.body));
      } catch (error) {
        res.status(error.status ?? 500).json({ error: error.message });
      }
    });
}
