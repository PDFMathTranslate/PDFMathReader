import { Storage } from 'nsh';

/** Which library documents are one recent document.
 *
 * Electron rewrites a PDF in place when its pages are edited, so the recent entry, its last
 * view, translation status, annotation key and quick links stay with the file. Here an edit
 * saves a new library document under the hash of its bytes, so each document a page edit (or a
 * device's edit) made is mapped to the library id of the document as first opened: its
 * annotation key, kept under `annotation-keys` as earlier builds kept it for quick links. Stores
 * keyed by library id look a document up through its lineage, which also carries what earlier
 * builds saved under the older ids. */

const KEY = 'annotation-keys';
let known: Record<string, string> = {};
let loading: Promise<Record<string, string>> | null = null;

/** The saved map of documents to their first id, read once. */
export function lineageLoaded(): Promise<Record<string, string>> {
  loading ??= Storage.getItem(KEY).then(
    (text) => {
      try {
        const parsed = JSON.parse(text ?? '{}') as unknown;
        if (parsed && typeof parsed === 'object')
          known = { ...(parsed as Record<string, string>), ...known };
      } catch {}
      return known;
    },
    () => known,
  );
  return loading;
}

void lineageLoaded();

/** The library id document `id` was first opened as: Electron's annotation key. */
export function firstId(id: string): string {
  return known[id] ?? id;
}

/** Every library id that is the same recent document as `id`, the first one first and `id`
 * last. */
export function lineage(id: string): string[] {
  const first = firstId(id);
  const ids = [first];
  for (const [other, key] of Object.entries(known))
    if (key === first && other !== first && other !== id) ids.push(other);
  if (id !== first) ids.push(id);
  return ids;
}

/** Makes document `to`, which an edit made of `from`, the same recent document as `from`.
 * Resolves to false when it already was. */
export async function carryLineage(from: string, to: string): Promise<boolean> {
  await lineageLoaded();
  const key = firstId(from);
  if (key === to || known[to] === key) return false;
  known[to] = key;
  await Storage.setItem(KEY, JSON.stringify(known)).catch(() => undefined);
  return true;
}
