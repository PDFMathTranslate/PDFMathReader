import { effect, Storage, untracked } from 'nsh';
import { onLeaveForeground, watchActivity } from '../activity/activity';
import { Application, isAvailable as desktopAvailable } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { lineage, lineageLoaded } from '../document-lineage';
import { recentIdOf, remember, sharedRecent, sourcePathOf } from '../library';
import { normalizeCrop, type PageCrop } from '../reader/crop-geometry';
import {
  PAGES_PER_ROW,
  type FitMode,
  type PagesPerRow,
  type ReadingDirection,
} from '../reader/mode';
import { parsePreferences, preferenceFile, PREFERENCES_KEY } from '../settings/preferences';
import type { SessionEntry } from '../storage/document-session';
import { electronDocumentSession } from '../storage/document-session-native';
import { electronRecents } from '../storage/recents-native';
import { viewFromElectron, viewToElectron } from './view-offset';
import {
  activeTab,
  defaultCrop,
  importOpened,
  loadLastLayout,
  measuredView,
  parkedWindows,
  type ReadingView,
  rememberLayout,
  restoreTabs,
  restoreWindow,
  type RestoredTab,
  type SavedDocumentView,
  type SidebarTab,
  scrollTick,
  setDocumentViews,
  sidebarVisible,
  type Tab,
  tabs,
} from '../session';
import { openParkedWindows } from '../shell/windows';
import { showTranslations } from '../translation/state';

/** Where the open documents are kept between launches, as Electron's `document-session.json`. */
export const SESSION_KEY = 'document-session';
/** Where each document's last reading view is kept; Electron's recents keep it for theirs. */
export const DOCUMENT_VIEWS_KEY = 'document-views';
/** As many views as the library keeps recent documents. */
const VIEWS_KEPT = 50;
const SAVE_DELAY_MS = 400;
const SIDEBAR_TABS: readonly SidebarTab[] = ['thumbnails', 'outline', 'annotations'];

/** One open document as the session keeps it: the library id and Electron's reading view. */
export interface SessionDocument {
  id: string;
  view: ReadingView;
  zoom: number | null;
  fit: FitMode;
  pagesPerRow: PagesPerRow;
  crop: PageCrop;
  direction: ReadingDirection;
  /** Whether the sidebar showed, and which view; absent in sessions saved before they were kept. */
  sidebar?: boolean;
  sidebarTab?: SidebarTab;
}

/** One window's documents: its tabs with a document, in tab bar order, and the one it showed. */
export interface SavedWindow {
  documents: SessionDocument[];
  active: number;
}

export interface SavedSession extends SavedWindow {
  /** The documents of the window worked in at quit, and the tab it showed among them. */
  documents: SessionDocument[];
  active: number;
  sidebar: boolean;
  /** The other windows open at quit, each reopened as a window of its own. */
  windows: SavedWindow[];
}

const finite = (value: unknown, low: number, high: number): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high
    ? value
    : null;

/** A saved document, checked as Electron's `validateReadingView` does (page within a million,
 * offsets within ±16 pages, zoom 10–400%, crop sides within 0–80%); `null` when it is not one. A
 * document saved without a crop takes the default page crop, as Electron's `cropFromView`. */
function sessionDocument(value: unknown): SessionDocument | null {
  if (!value || typeof value !== 'object') return null;
  const entry = value as Record<string, unknown>;
  const view = (entry.view ?? {}) as Record<string, unknown>;
  const page = finite(view.page, 0, 1_000_000);
  if (typeof entry.id !== 'string' || !entry.id || page === null) return null;
  const zoom = entry.zoom === null ? null : finite(entry.zoom, 0.1, 4);
  return {
    id: entry.id,
    view: {
      page: Math.floor(page),
      offsetX: finite(view.offsetX, -16, 16) ?? 0,
      offsetY: finite(view.offsetY, -16, 16) ?? 0,
    },
    zoom: entry.zoom === null || zoom === null ? null : zoom,
    fit: entry.fit === 'height' ? 'height' : 'width',
    pagesPerRow: PAGES_PER_ROW.includes(entry.pagesPerRow as PagesPerRow)
      ? (entry.pagesPerRow as PagesPerRow)
      : 1,
    crop: 'crop' in entry ? normalizeCrop(entry.crop) : defaultCrop(),
    direction: entry.direction === 'horizontal' ? 'horizontal' : 'vertical',
    ...(typeof entry.sidebar === 'boolean' ? { sidebar: entry.sidebar } : {}),
    ...(SIDEBAR_TABS.includes(entry.sidebarTab as SidebarTab)
      ? { sidebarTab: entry.sidebarTab as SidebarTab }
      : {}),
  };
}

function savedWindow(value: Record<string, unknown>): SavedWindow {
  const documents = Array.isArray(value.documents)
    ? value.documents.map(sessionDocument).filter((entry) => entry !== null)
    : [];
  const active = finite(value.active, 0, Math.max(0, documents.length - 1)) ?? 0;
  return { documents, active: Math.floor(active) };
}

/** A saved session, its entries checked one by one; unreadable ones are dropped, and so are
 * windows left without a document. */
export function parseSession(text: string | null): SavedSession {
  try {
    const value = JSON.parse(text ?? '') as Record<string, unknown>;
    const windows = Array.isArray(value.windows)
      ? value.windows
          .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
          .map(savedWindow)
          .filter((entry) => entry.documents.length > 0)
      : [];
    return {
      ...savedWindow(value),
      sidebar: typeof value.sidebar === 'boolean' ? value.sidebar : true,
      windows,
    };
  } catch {
    return { documents: [], active: 0, sidebar: true, windows: [] };
  }
}

/** The last reading view seen for each tab while it was shown, for tabs saved while hidden. */
const lastViews = new WeakMap<Tab, ReadingView>();

/** Notes where the shown tab is read, while its reader measures it. */
function noteView(): void {
  const view = measuredView();
  if (view) lastViews.set(untracked(activeTab), view);
}

function viewOf(tab: Tab): ReadingView {
  if (tab === untracked(activeTab)) noteView();
  return (
    lastViews.get(tab) ?? tab.pendingView ?? { page: untracked(tab.page), offsetX: 0, offsetY: 0 }
  );
}

function tabDocument(tab: Tab): SessionDocument {
  return {
    id: untracked(tab.document)!.id,
    view: viewOf(tab),
    zoom: untracked(tab.zoom),
    fit: untracked(tab.fit),
    pagesPerRow: untracked(tab.pagesPerRow),
    crop: untracked(tab.crop),
    direction: untracked(tab.direction),
    sidebar: untracked(tab.sidebarVisible),
    sidebarTab: untracked(tab.sidebarTab),
  };
}

function windowSession(windowTabs: readonly Tab[], shown: Tab): SavedWindow {
  const all = windowTabs.filter((tab) => untracked(tab.document));
  return {
    documents: all.map(tabDocument),
    active: Math.max(0, all.indexOf(shown)),
  };
}

/** A document's last view and whether it showed its translation then. */
type DocumentView = SavedDocumentView & { showTranslations: boolean };

/** The recent documents' last views, the most recently noted last. */
const documentViews = new Map<string, DocumentView>();
let savedViews: string | null = null;

/** Document `id`'s last view, or, for a document a page edit made, the latest of the documents
 * it was made from: Electron keeps a recent document's view across an edit. */
function savedViewOf(id: string): DocumentView | null {
  const shared = untracked(() => sharedRecent(id))?.view;
  if (shared) return viewFromElectron(shared, defaultCrop());
  const own = documentViews.get(id);
  if (own) return own;
  const ids = new Set(lineage(id));
  let latest: DocumentView | null = null;
  for (const [other, view] of documentViews) if (ids.has(other)) latest = view;
  return latest;
}

/** The view last written for each recent document, as JSON. */
const sharedViews = new Map<string, string>();

function shareView(id: string, view: DocumentView): void {
  const recentId = untracked(() => recentIdOf(id));
  if (!recentId) return;
  const next = viewToElectron(view);
  const text = JSON.stringify(next);
  if (sharedViews.get(recentId) === text) return;
  sharedViews.set(recentId, text);
  const recent = untracked(() => sharedRecent(id));
  if (recent) recent.view = next;
  electronRecents.setView(recentId, next).catch(() => sharedViews.delete(recentId));
}

function noteDocument(entry: SessionDocument): void {
  const { id, ...view } = entry;
  shareView(id, { ...view, showTranslations: untracked(showTranslations) });
  documentViews.delete(id);
  documentViews.set(id, { ...view, showTranslations: untracked(showTranslations) });
  while (documentViews.size > VIEWS_KEPT)
    documentViews.delete(documentViews.keys().next().value as string);
}

async function saveDocumentViews(): Promise<void> {
  const text = JSON.stringify(Object.fromEntries(documentViews));
  if (text === savedViews) return;
  savedViews = text;
  try {
    await Storage.setItem(DOCUMENT_VIEWS_KEY, text);
  } catch {
    savedViews = null;
  }
}

/** Saved document views, each checked as a session's documents are; unreadable ones dropped. */
export function parseDocumentViews(text: string | null): Map<string, DocumentView> {
  const views = new Map<string, DocumentView>();
  try {
    const value = JSON.parse(text ?? '') as Record<string, unknown>;
    for (const [id, entry] of Object.entries(value ?? {})) {
      const parsed = sessionDocument({ ...(entry as object), id });
      if (!parsed) continue;
      const { id: _, ...view } = parsed;
      const shown = (entry as Record<string, unknown>).showTranslations;
      views.set(id, { ...view, showTranslations: typeof shown === 'boolean' ? shown : true });
    }
  } catch {}
  return views;
}

/** Reads the recent documents' last views and the last layout, and lets opened documents take
 * them (`deliver` in `session.ts`). */
async function loadDocumentViews(): Promise<void> {
  const text = await Storage.getItem(DOCUMENT_VIEWS_KEY).catch(() => null);
  for (const [id, view] of parseDocumentViews(text)) documentViews.set(id, view);
  savedViews = text;
  await lineageLoaded();
  setDocumentViews({
    saved: (id) => savedViewOf(id),
    note(tab) {
      if (!untracked(tab.document)) return;
      noteDocument(tabDocument(tab));
      void saveDocumentViews();
    },
    showedTranslations: (id) => savedViewOf(id)?.showTranslations ?? null,
  });
  await loadLastLayout();
}

/** The session as it is now: each window's tabs with a document, in the tab bar's order, the
 * window worked in first. */
export function currentSession(): SavedSession {
  return {
    ...windowSession(untracked(tabs), untracked(activeTab)),
    sidebar: untracked(sidebarVisible),
    windows: untracked(parkedWindows)
      .map((entry) => windowSession(entry.tabs, entry.active))
      .filter((entry) => entry.documents.length > 0),
  };
}

let saved: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let saving = false;

/** Writes the session now, unless it is what was written last. */
export async function saveSession(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = undefined;
  const session = currentSession();
  rememberLayout();
  for (const entry of [session, ...session.windows].flatMap((saved) => saved.documents))
    noteDocument(entry);
  void saveDocumentViews();
  const text = JSON.stringify(session);
  if (text === saved) return;
  saved = text;
  try {
    const shared = await shareSession(session).catch(() => undefined);
    await Storage.setItem(SESSION_KEY, JSON.stringify({ ...session, shared }));
  } catch {
    saved = null;
  }
}

/** Writes the open documents that have a file into Electron's session, and resolves with what the
 * file then holds, by which the next launch sees whether Electron wrote it since. */
function shareSession(session: SavedSession): Promise<string> {
  const entry = (document: SessionDocument): SessionEntry | null => {
    const path = sourcePathOf(document.id);
    const { id: _id, ...view } = document;
    return path
      ? {
          path,
          view: viewToElectron({ ...view, showTranslations: untracked(showTranslations) }),
        }
      : null;
  };
  const documents = [session, ...session.windows]
    .flatMap((each) => each.documents)
    .map(entry)
    .filter((each) => each !== null);
  const shown = session.documents[session.active];
  return electronDocumentSession.replace(documents, shown ? entry(shown) : null);
}

/** Electron's session when Electron wrote it after this app's last one. */
async function newerSession(text: string | null): Promise<SessionEntry[] | null> {
  try {
    const own = text ? (JSON.parse(text) as { shared?: unknown }).shared : undefined;
    const snapshot = await electronDocumentSession.snapshot();
    if (snapshot === 'null' || snapshot === own) return null;
    return (JSON.parse(snapshot) as { documents: SessionEntry[] }).documents;
  } catch {
    return null;
  }
}

/** The tabs of Electron's open documents; files that are gone are left out. */
async function openSharedDocuments(documents: SessionEntry[]): Promise<RestoredTab[]> {
  const opened: RestoredTab[] = [];
  // Last to first, so that the first one ends up first among the recent documents.
  for (const { path, view } of [...documents].reverse()) {
    const document = await importOpened(path).catch(() => null);
    if (!document) continue;
    await remember(document, path);
    const shown = view ?? untracked(() => sharedRecent(document.id))?.view;
    const { showTranslations: _shown, ...place } = shown
      ? viewFromElectron(shown, defaultCrop())
      : {
          view: { page: 0, offsetX: 0, offsetY: 0 },
          zoom: null,
          fit: 'width' as const,
          pagesPerRow: 1 as const,
          crop: defaultCrop(),
          direction: 'vertical' as const,
          showTranslations: true,
        };
    opened.unshift({ ...place, document });
  }
  return opened;
}

function scheduleSave(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void saveSession(), SAVE_DELAY_MS);
}

/** Keeps the session saved as Electron's document session is: whenever a tab opens, closes or
 * moves, the shown tab changes, or a document is scrolled, zoomed, fitted or laid out anew
 * (after 400 ms of quiet), once more as the app quits, and whenever the reader leaves the
 * foreground (Electron's `saveReadingView` in `updateForeground`). */
export function startSessionSaver(): void {
  if (saving) return;
  saving = true;
  effect(() => {
    scrollTick();
    untracked(noteView);
  });
  effect(() => {
    scrollTick();
    sidebarVisible();
    activeTab();
    for (const tab of [...tabs(), ...parkedWindows().flatMap((entry) => entry.tabs)]) {
      tab.document();
      tab.page();
      tab.zoom();
      tab.fit();
      tab.pagesPerRow();
      tab.crop();
      tab.direction();
      tab.sidebarVisible();
      tab.sidebarTab();
    }
    untracked(scheduleSave);
  });
  if (desktopAvailable) Application.on('quit', saveSession);
  watchActivity();
  onLeaveForeground(() => {
    noteView();
    void saveSession();
  });
}

/** Opens a saved window's documents from the library, the ones gone from it left out. */
async function openWindowDocuments(
  saved: SavedWindow,
): Promise<{ entries: RestoredTab[]; active: number }> {
  const opened = await Promise.all(
    saved.documents.map(async (entry) => {
      try {
        return { ...entry, document: await Pdf.open(entry.id) };
      } catch {
        return null;
      }
    }),
  );
  const entries: RestoredTab[] = [];
  let active = 0;
  opened.forEach((entry, index) => {
    if (!entry) return;
    if (index === saved.active) active = entries.length;
    entries.push(entry);
  });
  return { entries, active };
}

async function restoreEnabled(): Promise<boolean> {
  try {
    const shared = (await preferenceFile.load())?.restoreDocuments;
    if (typeof shared === 'boolean') return shared;
  } catch {}
  try {
    const text = await Storage.getItem(PREFERENCES_KEY);
    return parsePreferences(text ? JSON.parse(text) : {}).restoreDocuments;
  } catch {
    return true;
  }
}

/** Electron's `restoreDocuments` at launch: with Restore documents on startup on, reopens the
 * documents open at the last quit, each in its tab where it was being read (page, place in it,
 * zoom, fit and pages per row) and the sidebar as it was; documents gone from the library are
 * skipped. Then keeps the session saved from here on. Call it once, at launch. */
export async function restoreSession(): Promise<void> {
  try {
    await loadDocumentViews();
    if (!(await restoreEnabled())) return;
    const text = await Storage.getItem(SESSION_KEY);
    const newer = await newerSession(text);
    if (newer) {
      const entries: RestoredTab[] = await openSharedDocuments(newer);
      if (entries.length) restoreTabs(entries, 0);
      return;
    }
    const session = parseSession(text);
    const { entries, active } = await openWindowDocuments(session);
    if (entries.length)
      restoreTabs(
        entries.map((entry) => ({ ...entry, sidebar: entry.sidebar ?? session.sidebar })),
        active,
      );
    const parked: string[] = [];
    for (const saved of session.windows) {
      const opened = await openWindowDocuments(saved);
      const id = restoreWindow(opened.entries, opened.active);
      if (id) parked.push(id);
    }
    openParkedWindows(parked);
  } finally {
    startSessionSaver();
  }
}
