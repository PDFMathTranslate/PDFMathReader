import { batch, computed, Picker, signal, type Signal, untracked } from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { errorMessage } from './backend';
import { remember } from './library';
import type { ViewMode } from './reader/mode';
import { PAGE_GUTTER, TOOLBAR_HEIGHT } from './shell/theme';
import { setCurrentPage } from './translation/scheduler';

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
export const ZOOM_STEP = 0.1;
const MAX_PDF_BYTES = 512 * 1024 * 1024;
/** The height the tab bar adds under the toolbar's controls while two or more tabs are open. */
export const TAB_BAR_HEIGHT = 36;
const CLOSED_TABS_KEPT = 20;

/** One document tab: the document it shows (none on its start page) and how it is being read. */
export interface Tab {
  id: number;
  document: Signal<PdfInfo | null>;
  page: Signal<number>;
  zoom: Signal<number | null>;
  searchOpen: Signal<boolean>;
  viewMode: Signal<ViewMode>;
  /** Where the page list was when the tab was last shown, restored when it is shown again: the
   * page at the top of the list and how far into it, as `ListRef.measureScrollPosition` says.
   * `null` opens the reader at the top of the tab's current page. */
  scrollPosition: ScrollPosition | null;
}

/** A place in the page list that holds while rows are measured: page `index`, `offset` points in. */
export interface ScrollPosition {
  index: number;
  offset: number;
}

interface ClosedTab {
  document: PdfInfo;
  page: number;
  zoom: number | null;
  index: number;
}

let nextTabId = 1;

function createTab(document: PdfInfo | null = null): Tab {
  return {
    id: nextTabId++,
    document: signal(document),
    page: signal(0),
    zoom: signal<number | null>(null),
    searchOpen: signal(false),
    viewMode: signal<ViewMode>('pages'),
    scrollPosition: null,
  };
}

const firstTab = createTab();
/** The open tabs, in the order the tab bar shows them. */
export const tabs = signal<Tab[]>([firstTab]);
const activeTabId = signal(firstTab.id);
/** The tab the window shows; every per-document export of this module describes it. */
export const activeTab = computed(() => {
  const id = activeTabId();
  return tabs().find((tab) => tab.id === id) ?? tabs()[0];
});
/** Whether the tab bar shows: as in the Electron app, only while two or more tabs are open. */
export const tabBarVisible = computed(() => tabs().length > 1);
/** The toolbar's height: 64 points, and 36 more for the tab bar while it shows. */
export const toolbarHeight = computed(
  () => TOOLBAR_HEIGHT + (tabBarVisible() ? TAB_BAR_HEIGHT : 0),
);
const closedTabs: ClosedTab[] = [];

/** A signal of the active tab: reads follow tab switches, writes go to the tab active at the time. */
export function activeTabSignal<T>(pick: (tab: Tab) => Signal<T>): Signal<T> {
  const read = (() => pick(activeTab())()) as Signal<T>;
  read.set = (value: T) => pick(untracked(activeTab)).set(value);
  read.update = (fn: (value: T) => T) => pick(untracked(activeTab)).update(fn);
  return read;
}

export const currentDocument = activeTabSignal((tab) => tab.document);
export const notice = signal<string | null>(null);
/** View points per PDF point chosen by the user; `null` fits the page width. */
export const zoom = activeTabSignal((tab) => tab.zoom);
/** The page area's width, kept by the reader. */
export const pageAreaWidth = signal(0);
/** The 1-point frame around each page, both sides together. */
export const PAGE_FRAME = 2;
/** The scale that fits the widest page in the page area, inside its gutters and frame. */
export const fitScale = computed(() => {
  const doc = currentDocument();
  const available = pageAreaWidth() - 2 * PAGE_GUTTER - PAGE_FRAME;
  if (!doc || available <= 0) return 1;
  const widest = Math.max(...doc.pages.map((page) => page.width), 1);
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / widest));
});
export const currentPage = activeTabSignal((tab) => tab.page);
export const sidebarVisible = signal(true);
export const searchOpen = activeTabSignal((tab) => tab.searchOpen);
export const settingsOpen = signal(false);

/** How the reader scrolls to page `index`; with `offsetPt` (and `leftPt`), to that point of it,
 * in page points from the page's top (and left) edge. */
export type PageNavigator = (index: number, offsetPt?: number, leftPt?: number) => void;

let pageNavigator: PageNavigator | null = null;

/** How the reader scrolls while text is drag-selected near its top or bottom edge. */
export type EdgeScroller = (pageY: number | null, onScroll?: (deltaY: number) => void) => void;

let edgeScroller: EdgeScroller | null = null;

export function pageScale(): number {
  return zoom() ?? fitScale();
}

/** How far the reader's page list advances per page of `doc` at `scale`: the page, its frame and
 * the gutter under it. */
export function pageStep(doc: PdfInfo, index: number, scale = pageScale()): number {
  return (doc.pages[index]?.height ?? 0) * scale + PAGE_FRAME + PAGE_GUTTER;
}

export function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));
}

export function zoomTo(value: number): void {
  zoom.set(clampScale(value));
}

export function zoomBy(delta: number): void {
  zoomTo(pageScale() + delta);
}

export function fitWidth(): void {
  zoom.set(null);
}

/** The reader registers how it scrolls to a page; the sidebar and pager call `goToPage`. */
export function setPageNavigator(navigate: PageNavigator | null): void {
  pageNavigator = navigate;
}

/** The reader registers how it scrolls while a text selection is dragged near its edges. */
export function setEdgeScroller(scroll: EdgeScroller | null): void {
  edgeScroller = scroll;
}

/** Tells the reader where the pointer is while text is drag-selected, as touches' `pageY`, or
 * `null` when the drag ends. Near the top or bottom edge of the page area the reader scrolls on
 * every frame, as the Electron app does, and calls `onScroll` with how far the pages moved. */
export function dragNearEdge(pageY: number | null, onScroll?: (deltaY: number) => void): void {
  edgeScroller?.(pageY, onScroll);
}

/** Records the page the reader shows and tells the translation scheduler. */
export function showPage(index: number): void {
  if (index === untracked(currentPage)) return;
  currentPage.set(index);
  setCurrentPage(index);
}

/** Shows page `index`: its top, or with `offsetPt` (page points from its top) that line 35% down
 * the page area and with `leftPt` that column a quarter across, as Electron reveals a match. */
export function goToPage(index: number, offsetPt?: number, leftPt?: number): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const target = Math.min(doc.pages.length - 1, Math.max(0, index));
  showPage(target);
  pageNavigator?.(target, offsetPt, leftPt);
}

/** Replaces the active tab's document (after its pages were edited), keeping the current page in range. */
export function replaceDocument(info: PdfInfo): void {
  batch(() => {
    currentDocument.set(info);
    const last = Math.max(0, info.pages.length - 1);
    if (untracked(currentPage) > last) showPage(last);
  });
}

/** Shows `tab` in the window. */
export function selectTab(tab: Tab): void {
  if (untracked(activeTab) === tab) return;
  activeTabId.set(tab.id);
  setCurrentPage(untracked(tab.page));
}

/** Shows the tab at `index`, counted from 0; past the end, the last tab. */
export function selectTabAt(index: number): void {
  const all = untracked(tabs);
  const tab = all[Math.min(index, all.length - 1)];
  if (tab) selectTab(tab);
}

/** Shows the next tab (`step` 1) or the previous one (`step` -1), wrapping around. */
export function selectAdjacentTab(step: 1 | -1): void {
  const all = untracked(tabs);
  const index = all.indexOf(untracked(activeTab));
  selectTab(all[(index + step + all.length) % all.length]);
}

/** Opens a tab after the active one, on `document` or on the start page, and shows it. */
export function newTab(document: PdfInfo | null = null): Tab {
  const tab = createTab(document);
  const all = untracked(tabs);
  const index = all.indexOf(untracked(activeTab));
  batch(() => {
    tabs.set([...all.slice(0, index + 1), tab, ...all.slice(index + 1)]);
    selectTab(tab);
  });
  return tab;
}

/** Moves `tab` to position `to` of the tab bar, counted from 0 after it is taken out. */
export function moveTab(tab: Tab, to: number): void {
  const rest = untracked(tabs).filter((other) => other !== tab);
  if (rest.length === untracked(tabs).length) return;
  const at = Math.min(rest.length, Math.max(0, to));
  tabs.set([...rest.slice(0, at), tab, ...rest.slice(at)]);
}

function rememberClosed(tab: Tab): void {
  const document = untracked(tab.document);
  if (!document) return;
  const index = untracked(tabs).indexOf(tab);
  closedTabs.push({ document, page: untracked(tab.page), zoom: untracked(tab.zoom), index });
  if (closedTabs.length > CLOSED_TABS_KEPT) closedTabs.shift();
}

/** Closes `tab`, remembering its document for Reopen Closed Tab. The neighbour on its right, else
 * on its left, takes its place; the last tab goes back to the start page instead. */
export function closeTab(tab: Tab): void {
  const all = untracked(tabs);
  const index = all.indexOf(tab);
  if (index < 0) return;
  if (all.length === 1) {
    closeDocument();
    return;
  }
  rememberClosed(tab);
  batch(() => {
    if (untracked(activeTab) === tab) selectTab(all[index + 1] ?? all[index - 1]);
    tabs.set(all.filter((other) => other !== tab));
  });
}

/** Closes every tab but `tab`, and shows it. */
export function closeOtherTabs(tab: Tab): void {
  selectTab(tab);
  for (const other of untracked(tabs)) if (other !== tab) closeTab(other);
}

/** Close Document (⌘W): the active tab while others are open; else its document, for the start page. */
export function closeActive(): void {
  if (untracked(tabs).length > 1) closeTab(untracked(activeTab));
  else closeDocument();
}

/** Opens the document of the most recently closed tab again, at the page it was on. */
export function reopenClosedTab(): void {
  const entry = closedTabs.pop();
  if (!entry) return;
  const all = untracked(tabs);
  const existing = all.find((tab) => untracked(tab.document)?.id === entry.document.id);
  if (existing) {
    selectTab(existing);
    return;
  }
  const tab = createTab(entry.document);
  tab.page.set(entry.page);
  tab.zoom.set(entry.zoom);
  const lone = all.length === 1 && !untracked(all[0].document);
  const at = Math.min(entry.index, all.length);
  batch(() => {
    tabs.set(lone ? [tab] : [...all.slice(0, at), tab, ...all.slice(at)]);
    selectTab(tab);
  });
}

/** Puts an opened document in a tab as the Electron app does: the tab that already shows it is
 * selected; else the active start page, or another start page, takes it; else a new tab opens. */
function deliver(info: PdfInfo): void {
  const all = untracked(tabs);
  const existing = all.find((tab) => untracked(tab.document)?.id === info.id);
  if (existing) {
    selectTab(existing);
    return;
  }
  const active = untracked(activeTab);
  const blank = [active, ...all].find((tab) => !untracked(tab.document));
  batch(() => {
    if (blank) {
      blank.page.set(0);
      blank.zoom.set(null);
      blank.viewMode.set('pages');
      blank.scrollPosition = null;
      blank.document.set(info);
      selectTab(blank);
    } else {
      newTab(info);
    }
  });
  setCurrentPage(0);
}

async function show(load: () => Promise<PdfInfo>): Promise<void> {
  try {
    const info = await load();
    await remember(info);
    deliver(info);
    notice.set(null);
  } catch (error) {
    notice.set(errorMessage(error));
  }
}

export function openFromLibrary(id: string): Promise<void> {
  return show(() => Pdf.open(id));
}

export async function openFromPicker(): Promise<void> {
  const [picked] = await Picker.pickFiles({
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
    maxSize: MAX_PDF_BYTES,
  });
  if (!picked) return;
  if (!picked.file) {
    notice.set(`${picked.name} is larger than 512 MB.`);
    return;
  }
  const data = new Uint8Array(await picked.file.arrayBuffer());
  await show(() => Pdf.importBytes(picked.name, data));
}

function pathOf(uri: string): string {
  return uri.startsWith('file:') ? decodeURIComponent(new URL(uri).pathname) : uri;
}

/** Opens the first PDF among dropped files or files the system handed over. */
export async function openPaths(uris: readonly string[]): Promise<void> {
  const path = uris.map(pathOf).find((candidate) => candidate.toLowerCase().endsWith('.pdf'));
  if (!path) {
    if (uris.length) notice.set('Only PDF documents can be opened.');
    return;
  }
  await show(() => Pdf.importPath(path));
}

/** Closes the active tab's document and shows its start page, remembering the document for
 * Reopen Closed Tab as Electron does whenever a document goes back to the start page. */
export function closeDocument(): void {
  const tab = untracked(activeTab);
  rememberClosed(tab);
  batch(() => {
    tab.document.set(null);
    tab.page.set(0);
    tab.zoom.set(null);
    tab.searchOpen.set(false);
    tab.viewMode.set('pages');
    tab.scrollPosition = null;
  });
}

/** The Library command: a new start-page tab while a document is open, as Electron's Recents does. */
export function showLibrary(): void {
  if (untracked(currentDocument)) newTab();
}
