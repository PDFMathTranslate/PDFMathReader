import { signal, Storage } from 'nsh';
import { lineage } from '../document-lineage';
import { recentIdOf, sharedRecent } from '../library';
import { documentStatus, drainChangedDocuments, type DocumentTranslationStatus } from './scheduler';
import { electronRecents } from '../storage/recents-native';

/** Each document's last translation snapshot, kept across launches under this storage key, and in
 * Electron's recent documents for those among them. */
const STATUS_KEY = 'translationStatus';
const LIMIT = 200;

export const translationStatuses = signal<Record<string, DocumentTranslationStatus>>({});
let loaded = false;

async function load(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const saved = await Storage.getItem(STATUS_KEY);
    if (saved) translationStatuses.set({ ...JSON.parse(saved), ...translationStatuses() });
  } catch {
    // A damaged record starts over.
  }
}

/** The last snapshot of `docId`'s translation (Electron's `translationStatus` of a recent
 * document), or `undefined` when it was never translated. A document a page edit made shows its
 * predecessors' latest until it is translated itself, as Electron's recent entry keeps its status
 * across an edit. */
export function documentTranslationStatus(docId: string): DocumentTranslationStatus | undefined {
  const statuses = translationStatuses();
  const shared = sharedRecent(docId)?.translationStatus as DocumentTranslationStatus | undefined;
  const local = statuses[docId];
  if (local || shared) return local && local.updatedAt >= (shared?.updatedAt ?? 0) ? local : shared;
  return lineage(docId)
    .map((id) => statuses[id])
    .filter((status) => status !== undefined)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0];
}

async function record(): Promise<void> {
  await load();
  const ids = drainChangedDocuments();
  if (!ids.length) return;
  const next = { ...translationStatuses() };
  for (const id of ids) {
    const status = await documentStatus(id);
    if (status) next[id] = status;
  }
  const kept = Object.entries(next)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, LIMIT);
  translationStatuses.set(Object.fromEntries(kept));
  await Storage.setItem(STATUS_KEY, JSON.stringify(Object.fromEntries(kept)));
  for (const id of ids) {
    const recentId = recentIdOf(id);
    const status = next[id];
    if (!recentId || !status) continue;
    const { totalPages, completedPages, partialPages, failedPages, engine, language, updatedAt } =
      status;
    await electronRecents
      .setTranslationStatus(recentId, {
        totalPages,
        completedPages,
        partialPages,
        failedPages,
        engine,
        language,
        updatedAt,
      })
      .catch(() => undefined);
  }
}

void load();
setInterval(() => void record(), 2000);

/** The document whose status dialog shows, with its name. */
export const statusDialog = signal<{ docId: string; name: string } | null>(null);

/** Library › a recent document's Translation Status…: Electron's `RecentTranslationStatus`. */
export function openTranslationStatus(docId: string, name: string): void {
  void record();
  statusDialog.set({ docId, name });
}
