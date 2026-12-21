import { batch, computed, Picker, signal, type Signal, Storage, untracked } from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { errorMessage } from './backend';
import { copyIsCurrent, library, RECENT_PREFIX, remember, sourcePathOf } from './library';
import { croppedSize, NO_CROP, normalizeCrop, type PageCrop } from './reader/crop-geometry';
import type { FitMode, PagesPerRow, ReadingDirection, ViewMode } from './reader/mode';
import { at } from './aids/strings';
import { importEpubPath, isEpub, openableExtensions, openablePath } from './epub/epub';
import { preferences } from './settings/preferences';
import { opensWindows, pageFrame, pageGutter, pageTopInset } from './aids/display';
import { TOOLBAR_HEIGHT } from './shell/theme';
import { showToast } from './shell/Toast';
import { menuText } from './shell/menu-strings';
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
  /** What the reader hides of every page's edges (View › Page Crop). */
  crop: Signal<PageCrop>;
  /** Electron's View › Layout: pages one under another (`vertical`, in rows of `pagesPerRow`)
   * or one beside another (`horizontal`, one page per column, scrolling sideways). */
  direction: Signal<ReadingDirection>;
  /** Where the page list was when the tab was last shown, restored when it is shown again: the
   * row of pages at the top of the list and how far into it, as `ListRef.measureScrollPosition`
   * says (a row holds `pagesPerRow` pages).
   * `null` opens the reader at the top of the tab's current page. */
  scrollPosition: ScrollPosition | null;
  /** Where the reader opens the tab the next time it shows it, before `scrollPosition`: a place a
   * restored session or a returned-to reference left. Consumed by the reader. */
  pendingView: ReadingView | null;
  /** Whether the tab shows the sidebar, and which of its views: as each Electron window keeps
   * `sidebar` and `sidebarMode`. */
  sidebarVisible: Signal<boolean>;
  sidebarTab: Signal<SidebarTab>;
}

/** The sidebar's views (Electron's `sidebarMode`). */
export type SidebarTab = 'thumbnails' | 'outline' | 'annotations';

/** A place in the page list that holds while rows are measured: row `index`, `offset` points in. */
export interface ScrollPosition {
  index: number;
  offset: number;
}

/** A reading position as Electron's `readingView` keeps it: the current page and how far its
 * top-left corner is above and left of the page area's visible top-left corner, in fractions of
 * the page's height and width (negative while the page starts lower, in the gutter). */
export interface ReadingView {
  page: number;
  offsetX: number;
  offsetY: number;
}

interface ClosedTab {
  document: PdfInfo;
  crop: PageCrop;
  direction: ReadingDirection;
  page: number;
  zoom: number | null;
  pagesPerRow: PagesPerRow;
  fit: FitMode;
  index: number;
}

let nextTabId = 1;
/** The layout last chosen in any tab, which new tabs start with, as Electron's saved view. */
const lastLayout: {
  pagesPerRow: PagesPerRow;
  fit: FitMode;
  direction: ReadingDirection;
  zoom: number | null;
} = {
  pagesPerRow: 1,
  fit: 'width',
  direction: 'vertical',
  zoom: null,
};

/** The layout new tabs start with, as Electron keeps `fit`, `zoom` (with a manual fit),
 * `direction` and `columns` in its preferences across launches. */
export type LastLayout = typeof lastLayout;

/** Where the last layout is kept between launches. */
export const LAST_LAYOUT_KEY = 'last-layout';

function saveLastLayout(): void {
  void Storage.setItem(LAST_LAYOUT_KEY, JSON.stringify(lastLayout)).catch(() => {});
}

/** Takes `value` (a manual zoom, or `null` for a fit) as the zoom new documents open with, at
 * once, as Electron writes `readerZoom` and `readerFit` the moment either changes. */
export function noteZoom(value: number | null): void {
  if (lastLayout.zoom === value) return;
  lastLayout.zoom = value;
  saveLastLayout();
}

/** Takes the active tab's layout as the one new tabs start with, and saves it when it changed:
 * Electron saves the window's fit, zoom, direction and columns with every view change. */
export function rememberLayout(): void {
  const tab = untracked(activeTab);
  if (!untracked(tab.document)) return;
  const next: LastLayout = {
    pagesPerRow: untracked(tab.pagesPerRow),
    fit: untracked(tab.fit),
    direction: untracked(tab.direction),
    zoom: untracked(tab.zoom),
  };
  if (JSON.stringify(next) === JSON.stringify(lastLayout)) return;
  Object.assign(lastLayout, next);
  saveLastLayout();
}

/** Reads the layout saved at the last launch into the one new tabs start with; the start page
 * shown before it is read takes it too. */
export async function loadLastLayout(): Promise<void> {
  let value: Record<string, unknown> = {};
  try {
    value = JSON.parse((await Storage.getItem(LAST_LAYOUT_KEY)) ?? '{}') ?? {};
  } catch {}
  if ([1, 2, 4].includes(value.pagesPerRow as number))
    lastLayout.pagesPerRow = value.pagesPerRow as PagesPerRow;
  if (value.fit === 'width' || value.fit === 'height') lastLayout.fit = value.fit;
  if (value.direction === 'vertical' || value.direction === 'horizontal')
    lastLayout.direction = value.direction;
  lastLayout.zoom =
    typeof value.zoom === 'number' && value.zoom >= MIN_SCALE && value.zoom <= MAX_SCALE
      ? value.zoom
      : null;
  for (const tab of untracked(tabs))
    if (!untracked(tab.document))
      batch(() => {
        tab.pagesPerRow.set(lastLayout.pagesPerRow);
        tab.fit.set(lastLayout.fit);
        tab.direction.set(lastLayout.direction);
      });
}

/** How a document was last being read, as Electron's recents keep it (`recents.setView`): its
 * reopening puts it back there. */
export interface SavedDocumentView {
  view: ReadingView;
  zoom: number | null;
  fit: FitMode;
  pagesPerRow: PagesPerRow;
  crop: PageCrop;
  direction: ReadingDirection;
  /** The sidebar as it was, when known. */
  sidebar?: boolean;
  sidebarTab?: SidebarTab;
}

/** Where documents' last views are kept (`navigation/restore.ts`). */
export interface DocumentViews {
  saved(id: string): SavedDocumentView | null;
  /** Notes how `tab` is being read, before its document leaves it. */
  note(tab: Tab): void;
  /** Whether document `id` showed its translation when last read; `null` if never read here. */
  showedTranslations(id: string): boolean | null;
}

let documentViews: DocumentViews | null = null;

export function setDocumentViews(views: DocumentViews | null): void {
  documentViews = views;
}

/** How document `id` was last being read, when it was read here. */
export function savedDocumentView(id: string): SavedDocumentView | null {
  return documentViews?.saved(id) ?? null;
}

/** Whether document `id` showed its translation when it was last read; `null` when unknown. */
export function savedShowTranslations(id: string): boolean | null {
  return documentViews?.showedTranslations(id) ?? null;
}

/** Puts a tab that just took document `info` where that document was last read, if it was. */
function applySavedView(tab: Tab, info: PdfInfo): void {
  const saved = documentViews?.saved(info.id);
  if (!saved) return;
  const page = Math.min(info.pages.length - 1, Math.max(0, saved.view.page));
  batch(() => {
    tab.page.set(page);
    tab.zoom.set(saved.zoom === null ? null : clampScale(saved.zoom));
    tab.fit.set(saved.fit);
    tab.pagesPerRow.set(saved.pagesPerRow);
    tab.crop.set(saved.crop);
    tab.direction.set(saved.direction);
    tab.pendingView = { ...saved.view, page };
    if (saved.sidebar !== undefined) tab.sidebarVisible.set(saved.sidebar);
    if (saved.sidebarTab) tab.sidebarTab.set(saved.sidebarTab);
  });
}

/** The crop a document opens with: Electron's Default page crop when it is on, else none. */
export function defaultCrop(): PageCrop {
  const settings = untracked(preferences);
  return settings.defaultPageCropEnabled
    ? normalizeCrop({ x: settings.defaultPageCropX, y: settings.defaultPageCropY })
    : NO_CROP;
}

function createTab(document: PdfInfo | null = null): Tab {
  return {
    id: nextTabId++,
    document: signal(document),
    page: signal(0),
    zoom: signal<number | null>(document ? lastLayout.zoom : null),
    searchOpen: signal(false),
    viewMode: signal<ViewMode>('pages'),
    pagesPerRow: signal<PagesPerRow>(lastLayout.pagesPerRow),
    fit: signal<FitMode>(lastLayout.fit),
    crop: signal<PageCrop>(document ? defaultCrop() : NO_CROP),
    direction: signal<ReadingDirection>(lastLayout.direction),
    scrollPosition: null,
    pendingView: null,
    sidebarVisible: signal(true),
    sidebarTab: signal<SidebarTab>('thumbnails'),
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
/** Whether the live window is in full screen, where Electron hides the toolbar, the tab bar and
 * the floating tools (`.is-fullscreen`, `--toolbar-height: 0px`). */
export const fullScreen = signal(false);
/** The toolbar's height: 64 points, and 36 more for the tab bar while it shows; none in full
 * screen. */
export const toolbarHeight = computed(() =>
  fullScreen() ? 0 : TOOLBAR_HEIGHT + (tabBarVisible() ? TAB_BAR_HEIGHT : 0),
);
const closedTabs: ClosedTab[] = [];

/** A signal of the active tab: reads follow tab switches, writes go to the tab active at the time. */
export function activeTabSignal<T>(pick: (tab: Tab) => Signal<T>): Signal<T> {
  const read = (() => pick(activeTab())()) as Signal<T>;
  read.set = (value: T) => pick(untracked(activeTab)).set(value);
  read.update = (fn: (value: T) => T) => pick(untracked(activeTab)).update(fn);
  return read;
}

/** The page area's width and height, kept by the reader and start page. */
export const pageAreaWidth = signal(0);
export const pageAreaHeight = signal(0);
export const currentDocument = activeTabSignal((tab) => tab.document);
export const notice = signal<string | null>(null);
/** View points per PDF point chosen by the user; `null` fits the page width. */
export const zoom = activeTabSignal((tab) => tab.zoom);
/** The 1-point frame around each page, both sides together. */
export const PAGE_FRAME = 2;
const fitMode = activeTabSignal((tab) => tab.fit);
const pagesPerRow = activeTabSignal((tab) => tab.pagesPerRow);
/** The active tab's page crop: `pageCrop()` reads it; change it with `applyCrop` and the Page Crop
 * commands of `reader/crop`, which keep the reading position. */
export const pageCrop = activeTabSignal((tab) => tab.crop);
/** The active tab's reading direction (View › Layout); change it with `setReadingDirection`. */
export const readingDirection = activeTabSignal((tab) => tab.direction);
/** Counts Fit Width / Fit Height commands, so choosing the fit in use again refits it to the page
 * now current, as Electron's `chooseFit` reruns `applyFit`. */
const fitTick = signal(0);
/** The scale of Fit Width or Fit Height, as Electron's `applyFit`: Fit Width shares the page
 * area's width, inside its gutters, among the pages of a row (a gutter between them) and fits the
 * current page to its share; Fit Height fits the current page between the toolbar and the bottom,
 * inside a gutter at each end. Each page keeps its 1-point frame. Pages are measured cropped,
 * and the horizontal layout fits one page across. The current page is the one when the fit is
 * chosen or the page area, crop or layout last changed: scrolling to a page of another size keeps
 * the scale, as in Electron. */
export const fitScale = computed(() => {
  const doc = currentDocument();
  if (!doc) return 1;
  fitTick();
  const crop = pageCrop();
  const index = Math.min(doc.pages.length - 1, Math.max(0, untracked(currentPage)));
  const page = doc.pages[index] ? croppedSize(doc.pages[index], crop) : { width: 1, height: 1 };
  let available: number;
  let extent: number;
  if (fitMode() === 'height') {
    available = pageAreaHeight() - toolbarHeight() - pageTopInset() - pageGutter() - pageFrame();
    extent = Math.max(page.height, 1);
  } else {
    const perRow = readingDirection() === 'horizontal' ? 1 : pagesPerRow();
    const count = Math.min(perRow, doc.pages.length) || 1;
    available =
      (pageAreaWidth() - 2 * pageGutter() - (count - 1) * pageGutter()) / count - pageFrame();
    extent = Math.max(page.width, 1);
  }
  if (available <= 0) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / extent));
});
export const currentPage = activeTabSignal((tab) => tab.page);
/** Whether the active tab shows the sidebar (⌘B), as Electron keeps it per window. */
export const sidebarVisible = activeTabSignal((tab) => tab.sidebarVisible);
/** The sidebar view the active tab shows: Thumbnails, Contents or Annotations. */
export const sidebarTab = activeTabSignal((tab) => tab.sidebarTab);
export const searchOpen = activeTabSignal((tab) => tab.searchOpen);
export const settingsOpen = signal(false);

/** How the reader scrolls to page `index`; with `offsetPt` (and `leftPt`), to that point of it,
 * in page points from the page's top (and left) edge. `animate` glides there as Electron's page
 * steps do (300 ms, smoothstep) unless the system reduces motion. `align` says where the point
 * lands, in fractions of the visible page area down and across: by default 35% down and a quarter
 * across, as Electron reveals a match; `{ down: 0, across: 0 }` puts it at the top-left corner,
 * as Electron follows a link and restores a reading view. */
export type PageNavigator = (
  index: number,
  offsetPt?: number,
  leftPt?: number,
  animate?: boolean,
  align?: { down: number; across: number },
) => void;

let pageNavigator: PageNavigator | null = null;

/** How the reader reports where the active tab is being read; `null` while no reader shows. */
export type ViewReader = () => ReadingView | null;

let viewReader: ViewReader | null = null;

/** Counts the reader's settled scrolls, so the session saver hears of moves within a page. */
export const scrollTick = signal(0);

/** What changes the pages' layout: a zoom (scaled about the current page's top, 140–360 ms), a
 * fit, or the pages per row (both morph the current page from its old frame, 300 ms). */
export type LayoutChange = 'zoom' | 'fit' | 'rows';

/** How the reader applies a layout change: it notes where the current page is, calls `apply`,
 * then keeps the page in place and animates the change, as Electron's reader does. */
export type LayoutChanger = (kind: LayoutChange, apply: () => void, animate?: boolean) => void;

let layoutChanger: LayoutChanger | null = null;

/** How the reader scrolls while text is drag-selected near its top or bottom edge. */
export type EdgeScroller = (pageY: number | null, onScroll?: (deltaY: number) => void) => void;

let edgeScroller: EdgeScroller | null = null;

export function pageScale(): number {
  return zoom() ?? fitScale();
}

export function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 10000) / 10000));
}

/** Applies a change to the pages' layout through the reader, which keeps the current page in
 * place and animates it; without a reader showing, it just applies it. */
export function changeLayout(kind: LayoutChange, apply: () => void, animate = true): void {
  if (layoutChanger && untracked(currentDocument)) layoutChanger(kind, apply, animate);
  else batch(apply);
}

/** Zooms to `value` view points per PDF point (10–400%) about the current page's top, animated
 * unless `animate` is false (Electron's `requestZoom(value, { animate: false })`, as a scrub). */
export function zoomTo(value: number, animate = true): void {
  const target = clampScale(value);
  if (Math.abs(target - untracked(pageScale)) < 0.00001 && untracked(zoom) !== null) return;
  changeLayout(
    'zoom',
    () => {
      zoom.set(target);
      noteZoom(target);
    },
    animate,
  );
}

/** Zooms in (`delta` > 0) or out by a step that feels the same at every scale, as Electron's
 * `zoomStep`: the scale times e^±|delta| (±10.5% for `ZOOM_STEP`). */
export function zoomBy(delta: number): void {
  const sign = delta >= 0 ? 1 : -1;
  zoomTo(untracked(pageScale) * Math.exp(sign * Math.abs(delta)));
}

function fit(mode: FitMode): void {
  lastLayout.fit = mode;
  noteZoom(null);
  if (untracked(zoom) === null && untracked(fitMode) === mode) {
    changeLayout('fit', () => fitTick.update((count) => count + 1));
    return;
  }
  changeLayout('fit', () => {
    fitMode.set(mode);
    zoom.set(null);
    fitTick.update((count) => count + 1);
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

/** Fit Width (⌘0): the current page fills a row's share of the page area's width; a toast names
 * the command, as Electron's `fit-width` command does. */
export function fitWidth(): void {
  fit('width');
  if (untracked(currentDocument)) showToast(menuText('fitWidth'));
}

/** Fit Height (⌘9): the current page fills the page area's height below the toolbar; a toast
 * names the command. */
export function fitHeight(): void {
  fit('height');
  if (untracked(currentDocument)) showToast(menuText('fitHeight'));
}

/** The reader registers how it scrolls to a page; the sidebar and pager call `goToPage`. */
export function setPageNavigator(navigate: PageNavigator | null): void {
  pageNavigator = navigate;
}

/** The reader registers how it measures the reading position (`readingView`). */
export function setViewReader(read: ViewReader | null): void {
  viewReader = read;
}

/** A reader going away gives up `read`, unless another reader has registered since. */
export function releaseViewReader(read: ViewReader): void {
  if (viewReader === read) viewReader = null;
}

/** Where the reader showing the active tab measures it is being read; `null` without one. */
export function measuredView(): ReadingView | null {
  return untracked(currentDocument) ? (viewReader?.() ?? null) : null;
}

/** Where the active tab is being read, as Electron's `readingView`; without a reader showing,
 * the top of its current page. */
export function readingView(): ReadingView | null {
  if (!untracked(currentDocument)) return null;
  return measuredView() ?? { page: untracked(currentPage), offsetX: 0, offsetY: 0 };
}

/** Puts the active tab back at `view` (Electron's `restoreReadingView`): the same point of the
 * same page at the top-left corner of the page area. */
export function showReadingView(view: ReadingView, animate = false): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const index = Math.min(doc.pages.length - 1, Math.max(0, view.page));
  const size = doc.pages[index];
  showPage(index);
  if (!pageNavigator) {
    const tab = untracked(activeTab);
    tab.pendingView = { ...view, page: index };
    tab.scrollPosition = null;
    return;
  }
  pageNavigator(index, view.offsetY * size.height, view.offsetX * size.width, animate, {
    down: 0,
    across: 0,
  });
}

/** Shows the point (`topPt`, `leftPt`) of page `index` at the top-left corner of the page area,
 * as Electron's `followReference` scrolls to a link's destination; without a point, the top of
 * the page. */
export function revealPoint(index: number, topPt?: number, leftPt?: number): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const target = Math.min(doc.pages.length - 1, Math.max(0, index));
  showPage(target);
  if (topPt === undefined && leftPt === undefined) pageNavigator?.(target);
  else pageNavigator?.(target, topPt ?? 0, leftPt, false, { down: 0, across: 0 });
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

/** How the reader scrolls its pages by a wheel's points, down and across. */
export type PageWheelScroller = (deltaY: number, deltaX: number) => void;

let pageWheelScroller: PageWheelScroller | null = null;

/** The reader registers how a wheel that a translated paragraph does not use scrolls the pages
 * (`null` where it cannot, as the horizontal layout). */
export function setPageWheelScroller(scroll: PageWheelScroller | null): void {
  pageWheelScroller = scroll;
}

/** A reader going away gives up `scroll`, unless another reader has registered since. */
export function releasePageWheelScroller(scroll: PageWheelScroller): void {
  if (pageWheelScroller === scroll) pageWheelScroller = null;
}

/** Scrolls the pages by what a wheel over a translated paragraph left; false when no reader
 * registered a way to. */
export function scrollPagesByWheel(deltaY: number, deltaX: number): boolean {
  if (!pageWheelScroller) return false;
  pageWheelScroller(deltaY, deltaX);
  return true;
}

export function canScrollPagesByWheel(): boolean {
  return pageWheelScroller !== null;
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
 * of the row above or below; one page in the horizontal layout), gliding there. Nothing happens past the first or last row. */
export function stepPage(delta: 1 | -1): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const count = untracked(readingDirection) === 'horizontal' ? 1 : untracked(pagesPerRow);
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
  rememberClosedTab(tab, untracked(tabs).indexOf(tab));
}

function rememberClosedTab(tab: Tab, index = 0): void {
  const document = untracked(tab.document);
  if (!document) return;
  documentViews?.note(tab);
  closedTabs.push({
    document,
    page: untracked(tab.page),
    zoom: untracked(tab.zoom),
    pagesPerRow: untracked(tab.pagesPerRow),
    fit: untracked(tab.fit),
    crop: untracked(tab.crop),
    direction: untracked(tab.direction),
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
  if (focusShowing(entry.document.id)) return;
  const all = untracked(tabs);
  const tab = createTab(entry.document);
  const saved = documentViews?.saved(entry.document.id);
  if (saved?.sidebar !== undefined) tab.sidebarVisible.set(saved.sidebar);
  if (saved?.sidebarTab) tab.sidebarTab.set(saved.sidebarTab);
  tab.page.set(entry.page);
  tab.zoom.set(entry.zoom);
  tab.pagesPerRow.set(entry.pagesPerRow);
  tab.fit.set(entry.fit);
  tab.crop.set(entry.crop);
  tab.direction.set(entry.direction);
  const lone = all.length === 1 && !untracked(all[0].document);
  const at = Math.min(entry.index, all.length);
  batch(() => {
    tabs.set(lone ? [tab] : [...all.slice(0, at), tab, ...all.slice(at)]);
    selectTab(tab);
  });
}

/** Selects the tab that shows document `id`, in whichever open window it is, and brings that
 * window to the front: Electron's `findDocumentWindow` and `focusDocumentWindow`, which look in
 * every window in both window modes. False when no tab shows it. */
function focusShowing(id: string): boolean {
  const here = untracked(tabs).find((tab) => untracked(tab.document)?.id === id);
  if (here) {
    selectTab(here);
    return true;
  }
  for (const [windowId, entry] of untracked(parked)) {
    const tab = entry.tabs.find((other) => untracked(other.document)?.id === id);
    if (!tab || !untracked(openWindows).includes(windowId)) continue;
    park(windowId, { ...entry, activeId: tab.id });
    activateWindow(windowId);
    windowControls?.focus(windowId);
    return true;
  }
  return false;
}

/** Puts an opened document in a tab as the Electron app does: the tab that already shows it is
 * selected, in whichever window it is (`focusShowing`); else the active start page, or another
 * start page, takes it; else a new tab opens. */
function deliver(info: PdfInfo): void {
  if (focusShowing(info.id)) return;
  const all = untracked(tabs);
  const active = untracked(activeTab);
  if (untracked(opensWindows) && windowControls) {
    if (untracked(active.document)) {
      const tab = createTab(info);
      applySavedView(tab, info);
      windowControls.open(addWindow([tab]));
      return;
    }
  }
  const blank = [active, ...all].find((tab) => !untracked(tab.document));
  let shown: Tab;
  batch(() => {
    if (blank) {
      blank.page.set(0);
      blank.zoom.set(lastLayout.zoom);
      blank.viewMode.set('pages');
      blank.scrollPosition = null;
      blank.pendingView = null;
      blank.crop.set(defaultCrop());
      blank.sidebarTab.set('thumbnails');
      blank.document.set(info);
      applySavedView(blank, info);
      selectTab(blank);
      shown = blank;
    } else {
      shown = newTab(info);
      applySavedView(shown, info);
    }
  });
  setCurrentPage(untracked(shown!.page));
}

/** Whether a document is being opened: the start page shows Electron's Opening PDF… meanwhile. */
export const opening = signal(false);

async function show(load: () => Promise<PdfInfo>, sourcePath?: string): Promise<void> {
  opening.set(true);
  try {
    const info = await load();
    await remember(info, sourcePath);
    deliver(info);
    notice.set(null);
    for (const listener of openedListeners) listener(info);
  } catch (error) {
    notice.set(errorMessage(error));
  } finally {
    opening.set(false);
  }
}

const openedListeners = new Set<(info: PdfInfo) => void>();

/** Calls `listener` each time the user opens a document (library, picker, Finder), after its
 * tab shows it; page edits and restored tabs do not count. Returns the unsubscribe. */
export function onDocumentOpened(listener: (info: PdfInfo) => void): () => void {
  openedListeners.add(listener);
  return () => openedListeners.delete(listener);
}

/** Opens a recent document: from its file, which the Electron app may have changed, or this app's
 * copy when the file is gone, was edited here or never was. */
export function openFromLibrary(id: string): Promise<void> {
  const path = sourcePathOf(id);
  if (id.startsWith(RECENT_PREFIX)) return path ? openPaths([path], true) : Promise.resolve();
  const edited = untracked(library).find((entry) => entry.id === id)?.edited;
  if (!path || edited || !openablePath(path)) return show(() => Pdf.open(id));
  return show(
    async () =>
      (await copyIsCurrent(id, path)) ? Pdf.open(id) : importOpened(path).catch(() => Pdf.open(id)),
    path,
  );
}

/** The document in the file at `path`, as the system or the recent documents gave it. */
export function importOpened(path: string): Promise<PdfInfo> {
  return isEpub(path) ? importEpubPath(path, true) : Pdf.importOpenedPath(path);
}

/** The start page's Try a sample document: Electron's bundled sample, opened as a picked file. */
export function openSample(): Promise<void> {
  return show(() => Pdf.importSample());
}

export async function openFromPicker(): Promise<void> {
  let path: string | null;
  try {
    path = await Pdf.pickDocumentPath();
  } catch {
    return openPickedBytes();
  }
  if (path) await openPaths([path], true);
}

/** Where the system has no open panel that gives paths: the picked file's bytes. */
async function openPickedBytes(): Promise<void> {
  const [picked] = await Picker.pickFiles({
    filters: [{ name: 'PDF documents', extensions: openableExtensions() }],
    maxSize: MAX_PDF_BYTES,
  });
  if (!picked) return;
  if (!picked.file) {
    notice.set(`${picked.name} is larger than 512 MB.`);
    return;
  }
  const data = new Uint8Array(await picked.file.arrayBuffer());
  await show(() =>
    isEpub(picked.name)
      ? Pdf.importEpubBytes(picked.name, data)
      : Pdf.importBytes(picked.name, data),
  );
}

function pathOf(uri: string): string {
  return uri.startsWith('file:') ? decodeURIComponent(new URL(uri).pathname) : uri;
}

/** Opens the first PDF (or EPUB book, while EPUB support is on) among dropped files or, with
 * `opened`, files the system handed over (which NSH does not grant `fs.read`, so they go
 * through `Pdf.importOpenedPath`). */
export async function openPaths(uris: readonly string[], opened = false): Promise<void> {
  const paths = uris.map(pathOf);
  const path = paths.find(openablePath);
  if (!path) {
    if (paths.some(isEpub)) notice.set(at('epubDisabled'));
    else if (uris.length) notice.set('Only PDF documents can be opened.');
    return;
  }
  if (isEpub(path)) {
    await show(() => importEpubPath(path, opened), path);
    return;
  }
  await show(() => (opened ? Pdf.importOpenedPath(path) : Pdf.importPath(path)), path);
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
    tab.pendingView = null;
    tab.sidebarTab.set('thumbnails');
  });
}

/** A document a saved session reopens, and how its tab was being read. */
export interface RestoredTab {
  document: PdfInfo;
  crop: PageCrop;
  direction: ReadingDirection;
  view: ReadingView;
  zoom: number | null;
  fit: FitMode;
  pagesPerRow: PagesPerRow;
  sidebar?: boolean;
  sidebarTab?: SidebarTab;
}

/** A tab for a saved session's document, at its page, place, zoom, fit, pages per row, crop and
 * layout. */
function restoredTab(entry: RestoredTab): Tab {
  const tab = createTab(entry.document);
  const last = entry.document.pages.length - 1;
  const page = Math.min(last, Math.max(0, entry.view.page));
  tab.page.set(page);
  tab.zoom.set(entry.zoom === null ? null : clampScale(entry.zoom));
  tab.fit.set(entry.fit);
  tab.pagesPerRow.set(entry.pagesPerRow);
  tab.crop.set(entry.crop);
  tab.direction.set(entry.direction);
  tab.pendingView = { ...entry.view, page };
  if (entry.sidebar !== undefined) tab.sidebarVisible.set(entry.sidebar);
  if (entry.sidebarTab) tab.sidebarTab.set(entry.sidebarTab);
  return tab;
}

/** Reopens a saved session's documents as Electron's `restoreDocuments` does at launch: each in a
 * tab of its own, in order, at its page, place, zoom, fit and pages per row, after the tabs
 * already showing a document (a file the system opened meanwhile, which keeps the focus); a lone
 * start page gives way.
 * Documents already open are left where they are. The tab at `active` is shown. */
export function restoreTabs(entries: readonly RestoredTab[], active = 0): void {
  const all = untracked(tabs);
  const open = new Set(all.map((tab) => untracked(tab.document)?.id).filter(Boolean));
  const restored = entries
    .filter((entry) => !open.has(entry.document.id))
    .map((entry) => ({ tab: restoredTab(entry), entry }));
  if (!restored.length) return;
  const kept = all.filter((tab) => untracked(tab.document));
  const shown = restored.find(({ entry }) => entry === entries[active])?.tab ?? restored[0].tab;
  const focusRestored = kept.length === 0;
  batch(() => {
    tabs.set([...kept, ...restored.map(({ tab }) => tab)]);
    if (focusRestored) {
      activeTabId.set(shown.id);
      setCurrentPage(untracked(shown.page));
    }
  });
  const last = restored[restored.length - 1].entry;
  lastLayout.fit = last.fit;
  lastLayout.pagesPerRow = last.pagesPerRow;
  lastLayout.direction = last.direction;
}

/** View › Layout › Vertical or Horizontal for the active tab, which new tabs then start with:
 * the reader lays its pages out anew and puts the current page where the page area starts, as
 * Electron's `layout:` command does. */
export function setReadingDirection(direction: ReadingDirection): void {
  lastLayout.direction = direction;
  const tab = untracked(activeTab);
  if (untracked(tab.direction) === direction) return;
  const view = readingView();
  batch(() => {
    if (untracked(tab.viewMode) !== 'pages') tab.viewMode.set('pages');
    tab.direction.set(direction);
    tab.scrollPosition = null;
    tab.pendingView = view;
  });
}

/** Crops the active tab's pages to `crop` and keeps the line at the top of the page area there,
 * as Electron's `applyCrop` restores the reading view after the pages change size. */
export function applyCrop(crop: PageCrop): void {
  const tab = untracked(activeTab);
  if (!untracked(tab.document)) return;
  const next = normalizeCrop(crop);
  const view = readingView();
  batch(() => tab.crop.set(next));
  if (view) showReadingView(view);
}

/** The Library command: a new start-page tab while a document is open, as Electron's Recents does;
 * while documents open in windows, a new window on its start page. */
export function showLibrary(): void {
  if (!untracked(currentDocument)) return;
  if (untracked(opensWindows) && windowControls) windowControls.open(addWindow());
  else newTab();
}

/** A window's tabs while another window is the live one: its tabs in tab bar order and the id of
 * the tab it shows. */
export interface WindowTabs {
  tabs: Tab[];
  activeId: number;
}

/** The window whose tabs are `tabs` and whose shown tab every per-document export describes: the
 * one the user works in, as only one reader runs at a time. Other windows keep their tabs parked
 * and show a still preview until they take the focus. */
export const liveWindow = signal('main');

/** Opens a parked window (`addWindow`'s id) on screen, and brings an open one to the front. */
export interface WindowControls {
  open(id: string): void;
  focus(id: string): void;
}

let windowControls: WindowControls | null = null;

/** Registers how windows open and take the focus (`shell/windows.tsx`), for Electron's Open
 * documents in Windows: while it is chosen, a document opened over another one opens in a window
 * of its own, and one already open in another window brings that window to the front. */
export function setWindowControls(controls: WindowControls | null): void {
  windowControls = controls;
}
/** The open windows' ids in the order they opened, the live one among them. */
export const openWindows = signal<string[]>(['main']);
const parked = signal<ReadonlyMap<string, WindowTabs>>(new Map());
let nextWindow = 2;

/** The tabs of window `id` and the tab it shows; `null` for a window that is not open. */
export function windowTabs(id: string): { tabs: Tab[]; active: Tab } | null {
  if (id === liveWindow()) return { tabs: tabs(), active: activeTab() };
  const entry = parked().get(id);
  if (!entry) return null;
  return {
    tabs: entry.tabs,
    active: entry.tabs.find((tab) => tab.id === entry.activeId) ?? entry.tabs[0],
  };
}

function park(id: string, entry: WindowTabs | null): void {
  const next = new Map(untracked(parked));
  if (entry) next.set(id, entry);
  else next.delete(id);
  parked.set(next);
}

/** Makes window `id` the live one: the live window's tabs are parked, and `id`'s become `tabs`,
 * its shown tab the active one. The reader moves there, as a tab switch moves it. */
export function activateWindow(id: string): void {
  const live = untracked(liveWindow);
  const entry = untracked(parked).get(id);
  if (id === live || !entry) return;
  batch(() => {
    const next = new Map(untracked(parked));
    next.delete(id);
    if (untracked(openWindows).includes(live))
      next.set(live, { tabs: untracked(tabs), activeId: untracked(activeTabId) });
    parked.set(next);
    tabs.set(entry.tabs);
    activeTabId.set(entry.activeId);
    liveWindow.set(id);
  });
  setCurrentPage(untracked(untracked(activeTab).page));
}

/** Opens a window with `windowTabs` (a start page without them), parked until it takes the focus;
 * returns its id. */
export function addWindow(windowTabs: Tab[] = [createTab()]): string {
  const id = `window-${nextWindow++}`;
  batch(() => {
    park(id, { tabs: windowTabs, activeId: windowTabs[windowTabs.length - 1].id });
    openWindows.set([...untracked(openWindows), id]);
  });
  return id;
}

/** Whether the live window's shown tab can move to a window of its own: it has others beside it. */
export const canMoveTabToNewWindow = computed(() => tabs().length > 1);

/** Window › Move Tab to New Window: takes `tab` out of the live window into a new window, its
 * neighbour taking its place; returns the new window's id, or `null` for a window's only tab. */
export function moveTabToNewWindow(tab: Tab = untracked(activeTab)): string | null {
  const all = untracked(tabs);
  const index = all.indexOf(tab);
  if (index < 0 || all.length < 2) return null;
  return batch(() => {
    if (untracked(activeTab) === tab) selectTab(all[index + 1] ?? all[index - 1]);
    tabs.set(all.filter((other) => other !== tab));
    return addWindow([tab]);
  });
}

/** Window › Merge All Windows: every other window's tabs join the live window's, after its own,
 * start pages left out; returns the ids of the windows emptied, for the caller to close. */
export function mergeAllWindows(): string[] {
  const others = [...untracked(parked).entries()];
  if (!others.length) return [];
  const joined = others.flatMap(([, entry]) => entry.tabs.filter((tab) => untracked(tab.document)));
  batch(() => {
    const own = untracked(tabs);
    const lone = own.length === 1 && !untracked(own[0].document);
    if (joined.length) tabs.set(lone ? joined : [...own, ...joined]);
    if (lone && joined.length) activeTabId.set(joined[0].id);
    parked.set(new Map());
    openWindows.set([untracked(liveWindow)]);
  });
  return others.map(([id]) => id);
}

/** A window closed: its documents are remembered for Reopen Closed Tab and its tabs dropped, and
 * when it was the live one, `next` (another open window) becomes live. The last window keeps its
 * tabs, for the Dock's reopen to show them again in the main window. */
export function windowClosed(id: string, next?: string): void {
  const open = untracked(openWindows);
  if (!open.includes(id)) return;
  const rest = open.filter((other) => other !== id);
  if (!rest.length) {
    batch(() => {
      openWindows.set([]);
      liveWindow.set('main');
    });
    return;
  }
  const live = untracked(liveWindow);
  const closing = id === live ? untracked(tabs) : (untracked(parked).get(id)?.tabs ?? []);
  for (const tab of closing) rememberClosedTab(tab);
  batch(() => {
    openWindows.set(rest);
    if (id !== live) {
      park(id, null);
      return;
    }
    const successor = next && rest.includes(next) ? next : rest[0];
    const entry = untracked(parked).get(successor)!;
    park(successor, null);
    tabs.set(entry.tabs);
    activeTabId.set(entry.activeId);
    liveWindow.set(successor);
  });
  setCurrentPage(untracked(untracked(activeTab).page));
}

/** The main window opened again (the Dock's reopen after the last window closed): it is live,
 * with the tabs the last window had. */
export function mainWindowReopened(): void {
  batch(() => {
    if (!untracked(openWindows).includes('main'))
      openWindows.set([...untracked(openWindows), 'main']);
    if (untracked(openWindows).length === 1) liveWindow.set('main');
  });
}

/** Reopens a saved window of the last session as a window of its own, its tabs restored; returns
 * its id, or `null` when none of its documents could be opened. */
export function restoreWindow(entries: readonly RestoredTab[], active = 0): string | null {
  if (!entries.length) return null;
  const restored = entries.map(restoredTab);
  const id = addWindow(restored);
  const shown = restored[Math.min(active, restored.length - 1)];
  park(id, { tabs: restored, activeId: shown.id });
  return id;
}

/** The parked windows' tabs, for the session saver: each window's tabs and the one it shows. */
export function parkedWindows(): { id: string; tabs: Tab[]; active: Tab }[] {
  return [...parked().entries()].map(([id, entry]) => ({
    id,
    tabs: entry.tabs,
    active: entry.tabs.find((tab) => tab.id === entry.activeId) ?? entry.tabs[0],
  }));
}
