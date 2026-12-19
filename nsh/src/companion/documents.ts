import { batch, computed, effect, Storage, untracked } from 'nsh';
import { AlertDialog } from 'nsh/base';
import { Pdf, type PdfInfo } from 'pdf-native';
import { at } from '../aids/strings';
import {
  type Annotation,
  annotationsOf,
  annotationsSaved,
  replaceAnnotations,
} from '../annotations/state';
import { lineage } from '../document-lineage';
import { writeEdit } from '../gallery/edits';
import { library, recentIdOf, replaceInLibrary } from '../library';
import {
  carryAnnotationKey,
  electronQuickLinks,
  quickLinksFromElectron,
  quickLinksOf,
  storedQuickLinks,
  storeQuickLinks,
  type QuickLink,
} from '../navigation/quick-links';
import { notice, openWindows, savedDocumentView, type Tab, windowTabs } from '../session';
import { companionHelperRunning, companionRequest, onCompanionMessage } from './companion';
import { showToast } from '../shell/Toast';

/** Electron's companion documents for the NSH app: PDFMathReader on iPhone and iPad lists this
 * Mac's recent documents, opens one for reading and annotating, and hands it back, through
 * Electron's document store run by `backend/companion.mjs` over the files of
 * `backend/companion-bridge.mjs`. As Electron's main process does for each window, this Mac holds
 * every document a tab shows (`claimDesktopDocument`), so a device cannot open it meanwhile, and
 * lets it go when no tab shows it any more, after its annotations reach the shared files. A
 * document a device holds does not open here: its tabs go back to the start page with Electron's
 * notice. What a device changed (its annotations, quick links, an edited PDF, a PDF it imported)
 * comes into the library once it lets go, or when this Mac opens the document. Documents are held
 * only while the helper runs: while sharing is on, or after a device has opened documents here. */

/** A document this Mac holds: its companion id and the session that holds it. */
interface Held {
  id: string;
  sessionID: string;
}

/** What a device changed, as `companion-bridge.mjs` `changes` reports it. */
interface DocumentChange {
  id: string;
  nshId: string | null;
  title: string;
  path: string;
  pdf: boolean;
  annotations?: unknown[];
  quickLinks?: QuickLink[];
}

const PUSH_DELAY_MS = 400;

const held = new Map<string, Held>();
/** The library documents the tabs of every window show. */
const openDocuments = computed(() => {
  const ids = new Set<string>();
  for (const id of openWindows())
    for (const tab of windowTabs(id)?.tabs ?? []) {
      const doc = tab.document();
      if (doc) ids.add(doc.id);
    }
  return [...ids].sort();
});
let wanted: string[] = [];

let queue: Promise<void> = Promise.resolve();
/** Runs `task` after the ones before it: holding, letting go and taking changes over never
 * overlap. */
function enqueue(task: () => Promise<void>): Promise<void> {
  queue = queue.then(task).catch(() => undefined);
  return queue;
}

/** Electron shares source PDFs only: a book opened from an EPUB stays on this Mac. */
const shareable = (id: string) =>
  !/\.epub$/i.test(untracked(library).find((entry) => entry.id === id)?.sourcePath ?? '');

/** Document `id`'s quick links as Electron shares them: pages from 1. */
async function storedLinks(id: string): Promise<QuickLink[]> {
  try {
    return electronQuickLinks(await storedQuickLinks(id));
  } catch {
    return [];
  }
}

/** Keeps the quick links a device sent for document `id` (Electron's, pages from 1). */
async function storeLinks(id: string, links: QuickLink[]): Promise<void> {
  const parsed = quickLinksFromElectron(links);
  await storeQuickLinks(id, parsed);
  quickLinksOf(id).set(parsed);
}

/** Electron's recent-document `view` of document `id`, for a device to open it there. */
function electronView(id: string) {
  const saved = savedDocumentView(id);
  if (!saved) return undefined;
  return {
    page: saved.view.page + 1,
    zoom: saved.zoom ?? 1,
    fit: saved.zoom === null ? (saved.fit === 'width' ? 'width' : 'page') : 'manual',
    columns: saved.pagesPerRow,
    direction: saved.direction,
    sidebar: saved.sidebar !== false,
  };
}

/** Shares the library with devices; resolves with each library id's companion id. */
async function push(): Promise<Record<string, string>> {
  await annotationsSaved();
  const entries = untracked(library).filter((entry) => shareable(entry.id));
  const documents = (
    await Promise.all(
      entries.map(async (entry) => {
        let path: string;
        try {
          path = Pdf.documentPath(entry.id);
        } catch {
          return null;
        }
        const annotations = await annotationsOf(entry.id).catch(() => []);
        const view = electronView(entry.id);
        return {
          nshId: entry.id,
          ...(entry.recentId ? { recentId: entry.recentId } : {}),
          lineage: lineage(entry.id),
          title: entry.title,
          path,
          pinned: entry.pinned === true,
          openedAt: entry.openedAt,
          annotations,
          quickLinks: await storedLinks(entry.id),
          ...(view ? { view } : {}),
        };
      }),
    )
  ).filter((document) => document !== null);
  const answer = await companionRequest({ type: 'documents', documents });
  return (answer.ids as Record<string, string> | undefined) ?? {};
}

/** Every tab of every window that shows document `id`. */
function tabsShowing(id: string): Tab[] {
  return untracked(openWindows).flatMap((window) =>
    (untracked(() => windowTabs(window))?.tabs ?? []).filter(
      (tab) => untracked(tab.document)?.id === id,
    ),
  );
}

/** Takes document `id` out of every tab, which shows its start page, as Electron closes a window's
 * document that a device holds. */
function closeEverywhere(id: string): void {
  batch(() => {
    for (const tab of tabsShowing(id)) {
      tab.document.set(null);
      tab.page.set(0);
      tab.zoom.set(null);
      tab.searchOpen.set(false);
      tab.viewMode.set('pages');
      tab.scrollPosition = null;
      tab.pendingView = null;
      tab.sidebarTab.set('thumbnails');
    }
  });
}

/** Takes over what a device changed in shared documents. An edited or imported PDF comes in as a
 * library document of its own, in the old one's place, with its annotations and quick links. */
async function adopt(changes: DocumentChange[]): Promise<void> {
  for (const change of changes) {
    try {
      const old = change.nshId;
      let id = old;
      if (change.pdf || !old) {
        const info: PdfInfo = await Pdf.importPath(change.path);
        if (old) await carryAnnotationKey(old, info.id);
        const items = change.annotations ?? (old ? await annotationsOf(old).catch(() => []) : []);
        const links = change.quickLinks ?? (old ? await storedLinks(old) : []);
        await Pdf.saveAnnotations(info.id, JSON.stringify(items));
        await replaceInLibrary(
          old,
          info,
          !old || !recentIdOf(old) || (await writeEdit(old, info.id)),
        );
        await storeLinks(info.id, links);
        if (old) {
          for (const tab of tabsShowing(old)) tab.document.set(info);
          const holding = held.get(old);
          if (holding) {
            held.delete(old);
            held.set(info.id, holding);
          }
        }
        id = info.id;
      } else {
        if (change.annotations) {
          await replaceAnnotations(old, change.annotations as Annotation[]);
        }
        if (change.quickLinks) await storeLinks(old, change.quickLinks);
      }
      await companionRequest({ type: 'adopted', document: change.id, nshId: id });
    } catch (error) {
      console.warn(`Could not take over ${change.title} from the companion`, error);
    }
  }
}

/** Electron's dialog for a document whose PDF changed while this Mac held it. */
async function openAnyway(): Promise<boolean> {
  const { action } = await AlertDialog.show({
    title: at('companionChanged'),
    description: at('companionChangedDetail'),
    actions: [
      { label: at('companionOpenAnyway'), id: 'open' },
      { label: at('companionCancel'), id: 'cancel', role: 'cancel' },
    ],
  });
  return action === 'open';
}

/** Holds document `nshId` for this Mac, as Electron's `claimCompanionID`; a document a device
 * holds leaves its tabs with Electron's notice. */
async function hold(nshId: string): Promise<void> {
  const id = (await push())[nshId];
  if (!id) return;
  const sessionID = `desktop-${crypto.randomUUID()}`;
  let answer = await companionRequest({ type: 'claim', document: id, sessionID });
  if (answer.code === 'REVISION_CONFLICT') {
    if (!(await openAnyway())) {
      closeEverywhere(nshId);
      return;
    }
    answer = await companionRequest({ type: 'claim', document: id, sessionID, accept: true });
  }
  if (answer.error !== undefined) {
    if (answer.code === 'DOCUMENT_LOCKED') {
      closeEverywhere(nshId);
      const device = typeof answer.deviceName === 'string' ? answer.deviceName.trim() : '';
      showToast(device ? at('companionLocked', { device }) : at('companionLockedElsewhere'), 5000);
    }
    return;
  }
  if ((answer.result as { available?: boolean } | undefined)?.available === false) return;
  held.set(nshId, { id, sessionID });
  await adopt((answer.changes as DocumentChange[] | undefined) ?? []);
}

/** Lets go of the documents no tab shows and holds the ones newly shown. */
async function reconcile(): Promise<void> {
  if (!untracked(companionHelperRunning)) {
    held.clear();
    return;
  }
  const open = new Set(wanted.filter(shareable));
  const leaving = [...held].filter(([nshId]) => !open.has(nshId));
  const ids = leaving.length ? await push() : {};
  for (const [nshId, claim] of leaving) {
    held.delete(nshId);
    const successor = [...open].find((other) => !held.has(other) && ids[other] === claim.id);
    if (successor) held.set(successor, claim);
    else
      await companionRequest({ type: 'release', document: claim.id, sessionID: claim.sessionID });
  }
  for (const nshId of open) if (!held.has(nshId)) await hold(nshId);
}

effect(() => {
  const running = companionHelperRunning();
  const open = openDocuments();
  untracked(() => {
    wanted = open;
    if (!running) held.clear();
    else void enqueue(reconcile);
  });
});

let pushTimer: ReturnType<typeof setTimeout> | undefined;
effect(() => {
  library();
  if (!companionHelperRunning()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => void enqueue(async () => void (await push())), PUSH_DELAY_MS);
});

onCompanionMessage((message) => {
  if (message.type !== 'document-changes' || !Array.isArray(message.changes)) return;
  const changes = message.changes as DocumentChange[];
  void enqueue(() =>
    adopt(changes.filter((change) => ![...held.values()].some((claim) => claim.id === change.id))),
  );
});

/** Resolves once the holds and changes asked for so far are done: for tests. */
export async function companionDocumentsSettled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await enqueue(async () => undefined);
}
