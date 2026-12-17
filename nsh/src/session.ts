import { batch, computed, Picker, signal, type Signal, untracked } from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { errorMessage } from './backend';
import { remember } from './library';
import type { FitMode, PagesPerRow, ViewMode } from './reader/mode';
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
  /** Pages side by side in each row of the reader: 1, 2 or 4 (Electron's Pages per Row). */
  pagesPerRow: Signal<PagesPerRow>;
  /** The edge the pages fit while `zoom` is `null`. */
  fit: Signal<FitMode>;
  /** Where the page list was when the tab was last shown, restored when it is shown again: the
   * row of pages at the top of the list and how far into it, as `ListRef.measureScrollPosition`
   * says (a row holds `pagesPerRow` pages).
   * `null` opens the reader at the top of the tab's current page. */
  scrollPosition: ScrollPosition | null;
}

/** A place in the page list that holds while rows are measured: row `index`, `offset` points in. */
export interface ScrollPosition {
  index: number;
  offset: number;
}

interface ClosedTab {
  document: PdfInfo;
  page: number;
  zoom: number | null;
  pagesPerRow: PagesPerRow;
  fit: FitMode;
  index: number;
}

let nextTabId = 1;
/** The layout last chosen in any tab, which new tabs start with, as Electron's saved view. */
const lastLayout: { pagesPerRow: PagesPerRow; fit: FitMode } = { pagesPerRow: 1, fit: 'width' };

function createTab(document: PdfInfo | null = null): Tab {
  return {
    id: nextTabId++,
    document: signal(document),
    page: signal(0),
    zoom: signal<number | null>(null),
    searchOpen: signal(false),
    viewMode: signal<ViewMode>('pages'),
    pagesPerRow: signal<PagesPerRow>(lastLayout.pagesPerRow),
    fit: signal<FitMode>(lastLayout.fit),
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
/** The page area's width and height, kept by the reader. */
export const pageAreaWidth = signal(0);
export const pageAreaHeight = signal(0);
/** The 1-point frame around each page, both sides together. */
export const PAGE_FRAME = 2;
const fitMode = activeTabSignal((tab) => tab.fit);
const pagesPerRow = activeTabSignal((tab) => tab.pagesPerRow);
/** The scale of Fit Width or Fit Height, as Electron's `applyFit`: Fit Width shares the page
 * area's width, inside its gutters, among the pages of a row (a gutter between them) and fits the
 * widest page to its share; Fit Height fits the tallest page between the toolbar and the bottom,
 * inside a gutter at each end. Each page keeps its 1-point frame. */
export const fitScale = computed(() => {
  const doc = currentDocument();
  if (!doc) return 1;
  let available: number;
  let extent: number;
  if (fitMode() === 'height') {
    available = pageAreaHeight() - toolbarHeight() - 2 * PAGE_GUTTER - PAGE_FRAME;
    extent = Math.max(...doc.pages.map((page) => page.height), 1);
  } else {
    const count = Math.min(pagesPerRow(), doc.pages.length) || 1;
    available =
      (pageAreaWidth() - 2 * PAGE_GUTTER - (count - 1) * PAGE_GUTTER) / count - PAGE_FRAME;
    extent = Math.max(...doc.pages.map((page) => page.width), 1);
  }
  if (available <= 0) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / extent));
});
export const currentPage = activeTabSignal((tab) => tab.page);
export const sidebarVisible = signal(true);
export const searchOpen = activeTabSignal((tab) => tab.searchOpen);
export const settingsOpen = signal(false);

/** How the reader scrolls to page `index`; with `offsetPt` (and `leftPt`), to that point of it,
 * in page points from the page's top (and left) edge. `animate` glides there as Electron's page
 * steps do (300 ms, smoothstep) unless the system reduces motion. */
export type PageNavigator = (
  index: number,
  offsetPt?: number,
  leftPt?: number,
  animate?: boolean,
) => void;

let pageNavigator: PageNavigator | null = null;

/** What changes the pages' layout: a zoom (scaled about the current page's top, 140–360 ms), a
 * fit, or the pages per row (both morph the current page from its old frame, 300 ms). */
export type LayoutChange = 'zoom' | 'fit' | 'rows';

/** How the reader applies a layout change: it notes where the current page is, calls `apply`,
 * then keeps the page in place and animates the change, as Electron's reader does. */
export type LayoutChanger = (kind: LayoutChange, apply: () => void) => void;

let layoutChanger: LayoutChanger | null = null;

/** How the reader scrolls while text is drag-selected near its top or bottom edge. */
export type EdgeScroller = (pageY: number | null, onScroll?: (deltaY: number) => void) => void;

let edgeScroller: EdgeScroller | null = null;

export function pageScale(): number {
  return zoom() ?? fitScale();
}

export function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));
}

/** Applies a change to the pages' layout through the reader, which keeps the current page in
 * place and animates it; without a reader showing, it just applies it. */
export function changeLayout(kind: LayoutChange, apply: () => void): void {
  if (layoutChanger && untracked(currentDocument)) layoutChanger(kind, apply);
  else batch(apply);
}

/** Zooms to `value` view points per PDF point (10–400%), animated about the current page's top. */
export function zoomTo(value: number): void {
  const target = clampScale(value);
  if (Math.abs(target - untracked(pageScale)) < 0.00001 && untracked(zoom) !== null) return;
  changeLayout('zoom', () => zoom.set(target));
}

/** Zooms in (`delta` > 0) or out by a step that feels the same at every scale, as Electron's
 * `zoomStep`: the scale times e^±|delta| (±10.5% for `ZOOM_STEP`). */
export function zoomBy(delta: number): void {
  const sign = delta >= 0 ? 1 : -1;
  zoomTo(untracked(pageScale) * Math.exp(sign * Math.abs(delta)));
}

function fit(mode: FitMode): void {
  lastLayout.fit = mode;
  if (untracked(zoom) === null && untracked(fitMode) === mode) return;
  changeLayout('fit', () => {
    fitMode.set(mode);
    zoom.set(null);
  });
}

/** Lays the active tab's pages out `count` to a row (1, 2 or 4), with the current page's row at
 * the top, morphing the current page from where it was (Electron's Pages per Row). */
export function setPagesPerRow(count: PagesPerRow): void {
  if (![1, 2, 4].includes(count)) return;
  lastLayout.pagesPerRow = count;
  const tab = untracked(activeTab);
  if (untracked(tab.viewMode) !== 'pages') tab.viewMode.set('pages');
  if (untracked(tab.pagesPerRow) === count) return;
  changeLayout('rows', () => {
    tab.pagesPerRow.set(count);
    tab.scrollPosition = null;
  });
}

/** Fit Width (⌘0): the widest page, a row's share of the page area's width, fills it. */
export function fitWidth(): void {
  fit('width');
}

/** Fit Height (⌘9): the tallest page fills the page area's height below the toolbar. */
export function fitHeight(): void {
  fit('height');
}

/** The reader registers how it scrolls to a page; the sidebar and pager call `goToPage`. */
export function setPageNavigator(navigate: PageNavigator | null): void {
  pageNavigator = navigate;
}

/** The reader registers how it applies zooms, fits and pages per row; `changeLayout` calls it. */
export function setLayoutChanger(change: LayoutChanger | null): void {
  layoutChanger = change;
}

/** A reader going away gives up `change`, unless another reader has registered since. */
export function releaseLayoutChanger(change: LayoutChanger): void {
  if (layoutChanger === change) layoutChanger = null;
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

/** Glides to the top of page `index` as Electron's Go menu, page field and First/Last Page do:
 * 300 ms, smoothstep, or at once while the system reduces motion. */
export function jumpToPage(index: number): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const target = Math.min(doc.pages.length - 1, Math.max(0, index));
  showPage(target);
  pageNavigator?.(target, undefined, undefined, true);
}

/** Previous (`-1`) or Next Page (`1`), as Electron steps: by a whole row of pages (the first page
 * of the row above or below), gliding there. Nothing happens past the first or last row. */
export function stepPage(delta: 1 | -1): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const count = untracked(pagesPerRow);
  const row = Math.floor(untracked(currentPage) / count) + delta;
  if (row < 0 || row * count >= doc.pages.length) return;
  jumpToPage(row * count);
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
  closedTabs.push({
    document,
    page: untracked(tab.page),
    zoom: untracked(tab.zoom),
    pagesPerRow: untracked(tab.pagesPerRow),
    fit: untracked(tab.fit),
    index,
  });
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
  tab.pagesPerRow.set(entry.pagesPerRow);
  tab.fit.set(entry.fit);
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

/** Opens the first PDF among dropped files or, with `opened`, files the system handed over
 * (which NSH does not grant `fs.read`, so they go through `Pdf.importOpenedPath`). */
export async function openPaths(uris: readonly string[], opened = false): Promise<void> {
  const path = uris.map(pathOf).find((candidate) => candidate.toLowerCase().endsWith('.pdf'));
  if (!path) {
    if (uris.length) notice.set('Only PDF documents can be opened.');
    return;
  }
  await show(() => (opened ? Pdf.importOpenedPath(path) : Pdf.importPath(path)));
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
