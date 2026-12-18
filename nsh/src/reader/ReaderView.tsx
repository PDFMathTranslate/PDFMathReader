import {
  batch,
  cleanup,
  computed,
  createAnimatedValue,
  effect,
  keymap,
  List,
  type ListRef,
  Scroll,
  type ScrollRef,
  signal,
  untracked,
  View,
  type ViewRef,
} from 'nsh';
import { reducedMotion as reduceMotion } from '../shell/motion';
import type { PdfInfo } from 'pdf-native';
import { type Frame, setReaderPageFrames } from '../gallery/flight';
import { GalleryView } from '../gallery/GalleryView';
import { setPageAreaLeft } from '../gallery/flight';
import { ReaderKeys } from '../navigation/commands';
import { arrowKeysHeld } from '../shell/focus-group';
import { noteCurrentPage } from '../navigation/history';
import {
  noteProgrammaticScroll,
  notePointer,
  noteUserScroll,
  watchImmersiveHeader,
} from '../navigation/immersive';
import { preferences } from '../settings/preferences';
import { watchSearchReturn } from '../navigation/quick-links';
import { backgroundThrottled, watchActivity } from '../activity/activity';
import { ReturnPill } from '../navigation/ReturnPill';
import { SearchBar } from '../search/SearchBar';
import {
  activeTab,
  currentPage,
  type LayoutChange,
  pageAreaHeight,
  pageAreaWidth,
  pageCrop,
  pageScale,
  clampScale,
  MAX_SCALE,
  MIN_SCALE,
  zoom,
  type ReadingView,
  type ScrollPosition,
  scrollTick,
  setEdgeScroller,
  setPageWheelScroller,
  releasePageWheelScroller,
  releaseLayoutChanger,
  releaseViewReader,
  setLayoutChanger,
  setPageNavigator,
  setViewReader,
  showPage,
  sidebarVisible,
  toolbarHeight,
  noteZoom,
} from '../session';
import { Sidebar, sidebarWidthIn } from '../shell/Sidebar';
import { CompareView } from '../translation/CompareView';
import { CornerAnchor } from '../shell/corner-anchor';
import { pageFrame, pageGutter, pageTopInset } from '../aids/display';
import { fills } from '../shell/theme';
import { TitlebarWash } from '../shell/TitlebarWash';
import { createToolsVisibility, FloatingTools } from './FloatingTools';
import { pagesPerRow, readingDirection, viewMode } from './mode';
import { CropDialog } from './CropDialog';
import { HorizontalPages, pinchHandler as horizontalPinch } from './HorizontalPages';
import { PageView } from './PageView';
import { createControlWheel } from './control-wheel';
import { noteParagraphPointer, paragraphRowWheel } from '../translation/paragraphWheel';
import { compactY, expandY, pageCompaction } from '../translation/compaction';
import { croppedSize, cropIsActive, type PageCrop } from './crop-geometry';
import type { PageGeometry } from './types';
import { shownHeight, shownWidth } from './types';

/** How near the page area's top or bottom edge a selection drag scrolls, and how fast at most
 * (points per frame), as Electron's text-layer selection does. */
const EDGE = 48;
const EDGE_SPEED = 24;
/** Where a revealed point lands: 35% down the page area and a quarter across, as in Electron. */
const REVEAL_DOWN = 0.35;
const REVEAL_ACROSS = 0.25;
/** Electron's `animatePageScroll`: 300 ms along a smoothstep, no overshoot. */
const PAGE_JUMP_MS = 300;
/** Chromium's Space step, as a share of the visible height. */
const SCROLL_PAGE = 0.875;
/** Chromium's arrow-key step, in points. */
const SCROLL_STEP = 40;
/** Electron's `captureLayoutMotion`, which morphs the current page into its new frame when the
 * fit or the pages per row change. */
const LAYOUT_MS = 300;
/** How long after its last event a pinch counts as over when no `end` comes (Electron's
 * `finishPinch` timer). */
const PINCH_IDLE_MS = 160;
const LAYOUT_EASING: [number, number, number, number] = [0.22, 0.75, 0.2, 1];
/** Electron's `zoomKeyframes`: the scale at these points of a zoom, linear between them. */
const ZOOM_OFFSETS = [0, 0.18, 0.5, 0.82, 1];

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(Math.max(low, high), value));
const smoothstep = (value: number) => {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
};

/** Electron's `zoomAnimationDuration`: 140–360 ms, longer for larger zoom steps. */
const zoomDuration = (ratio: number) =>
  Math.min(360, Math.max(140, 150 + Math.abs(Math.log(ratio)) * 140));
/** Electron's `zoomScaleAt`: the transform scale at `progress` of a zoom whose new pages are
 * `ratio` times the size of the old ones, moving smoothly in log scale. */
const zoomScaleAt = (ratio: number, progress: number) =>
  Math.exp(Math.log(ratio) * (1 - smoothstep(progress)));

/** One row of the reader: `pagesPerRow` pages side by side, top-aligned, a gutter apart and
 * centred together, as Electron's `buildReaderLayout` lays out vertical rows. */
interface PageRow {
  key: string;
  start: number;
  pages: PageGeometry[];
  /** The row's pages with their frames and the gutters between them. */
  width: number;
  /** Its tallest page with its frame. */
  height: number;
}

/** Optimize Paragraph Gaps' cuts of a page, where Electron applies them: one page a row in the
 * reading interaction mode, the pages uncropped (vertical reading only reaches here). */
function gapCuts(docId: string, index: number, heightPt: number, count: number, crop: PageCrop) {
  if (count !== 1 || cropIsActive(crop) || preferences().interactionMode !== 'reading') return {};
  const cuts = pageCompaction(docId, index, heightPt);
  return cuts.length ? { cuts } : {};
}

function buildRows(doc: PdfInfo, scale: number, count: number, crop: PageCrop): PageRow[] {
  const rows: PageRow[] = [];
  for (let start = 0; start < doc.pages.length; start += count) {
    const pages = doc.pages.slice(start, start + count).map((size, offset) => ({
      docId: doc.id,
      index: start + offset,
      widthPt: size.width,
      heightPt: size.height,
      scale,
      crop,
      ...gapCuts(doc.id, start + offset, size.height, count, crop),
    }));
    rows.push({
      key: `${doc.id}:${count}:${start}`,
      start,
      pages,
      width:
        pages.reduce((sum, page) => sum + shownWidth(page) * scale + pageFrame(), 0) +
        (pages.length - 1) * pageGutter(),
      height: Math.max(...pages.map((page) => shownHeight(page) * scale + pageFrame())),
    });
  }
  return rows;
}

/** How far the list advances per row: the row and the gutter under it. */
const rowStep = (rows: PageRow[], index: number) => (rows[index]?.height ?? 0) + pageGutter();

/** Where row `target`'s top is, in points down from the top of the list's viewport, when the
 * viewport starts at `position`. */
function rowTop(rows: PageRow[], position: ScrollPosition, target: number): number {
  let top = -position.offset;
  for (let index = position.index; index < target; index++) top += rowStep(rows, index);
  for (let index = target; index < position.index; index++) top -= rowStep(rows, index);
  return top;
}

/** The left edge of page `index`'s frame across the pages' full width `width`. */
function pageLeft(rows: PageRow[], width: number, index: number, count: number): number {
  const row = rows[Math.floor(index / count)];
  if (!row) return 0;
  let left = (width - row.width) / 2;
  for (const page of row.pages) {
    if (page.index === index) break;
    left += shownWidth(page) * page.scale + pageFrame() + pageGutter();
  }
  return left;
}

/** The pages' width with their gutters: wider than the page area, the pages scroll sideways. */
const fullWidth = (rows: PageRow[], shown: number) =>
  Math.max(shown, Math.max(0, ...rows.map((row) => row.width)) + 2 * pageGutter());

/** The size most rows have, which the list assumes for rows it has not measured, so offsets past
 * them (a page jump's glide, the scroll bar) come out right for documents of one page size. */
function typicalHeight(rows: PageRow[]): number {
  if (!rows.length) return 800;
  const heights = rows.map((row) => row.height).sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)];
}

/** The page area that registered the gallery's page frames last; a snapshot an unmounted one
 * leaves is cleared only while no other has registered since. */
let framesOwner = 0;

function PageArea(props: { doc: () => PdfInfo }) {
  let list: ListRef | undefined;
  let scroller: ScrollRef | undefined;
  let area: ViewRef | undefined;
  const tab = untracked(activeTab);
  const startPage = untracked(currentPage);
  const startView = tab.pendingView;
  tab.pendingView = null;
  let restoring = startView !== null || tab.scrollPosition !== null || startPage > 0;
  let scrollY = 0;
  let eventMaxY: number | null = null;
  let measuring = 0;
  /** The content offset at which `tab.scrollPosition` was measured; `null` while it is the place
   * something just scrolled to, which the list has not reported yet. */
  let positionY: number | null = null;
  /** Counts the paragraph anchor's scrolls: a position measured before one is out of date. */
  let anchored = 0;
  const scrollX = signal(0);
  const viewport = signal({ width: 0, height: 0 });
  const tools = createToolsVisibility();
  const rows = computed(() => buildRows(props.doc(), pageScale(), pagesPerRow(), pageCrop()));
  const visibleHeight = () => Math.max(0, viewport().height - toolbarHeight());
  const contentWidth = computed(() => fullWidth(rows(), viewport().width));
  const wide = () => contentWidth() > viewport().width + 0.5;
  /** The list's last scroll offset as it reported it, else the length of the measured rows. */
  const maxScrollY = () => {
    if (eventMaxY !== null) return eventMaxY;
    let length = toolbarHeight() + pageTopInset();
    for (let index = 0; index < rows().length; index++) length += rowStep(rows(), index);
    return Math.max(0, length - viewport().height);
  };
  /** Where the list's viewport starts: as last measured, else at the current page's row. */
  const position = (): ScrollPosition =>
    tab.scrollPosition ?? {
      index: Math.floor(untracked(currentPage) / untracked(pagesPerRow)),
      offset: -(untracked(toolbarHeight) + pageTopInset()),
    };

  /** Electron's paragraph anchor for Optimize Paragraph Gaps: when cuts change the height of the
   * row at the top of the view or of a row above it, the point of the page under the toolbar
   * stays where it was. It is found on the whole page through the old cuts and placed again
   * through the new ones. Pages are scanned one by one, so cuts may change again before the list
   * reports the last anchor's scroll: the view is taken from its row and the offset into it, which
   * the anchor sets itself, not from the content offset, which is still that of the old heights. */
  let cutRows: PageRow[] | null = null;
  effect(() => {
    const current = rows();
    untracked(() => {
      const previous = cutRows;
      cutRows = current;
      if (!previous || restoring || gliding || previous.length !== current.length) return;
      if (previous[0]?.key.split(':')[0] !== current[0]?.key.split(':')[0]) return;
      const at = position();
      const moved = positionY === null ? 0 : scrollY - positionY;
      const visibleTop = toolbarHeight();
      let top = rowTop(previous, { index: at.index, offset: at.offset + moved }, 0);
      let row = 0;
      while (row < previous.length - 1 && top + rowStep(previous, row) <= visibleTop)
        top += rowStep(previous, row++);
      let changed = false;
      for (let index = 0; index <= row; index++)
        if (Math.abs(previous[index].height - current[index].height) > 0.01) changed = true;
      if (!changed) return;
      const before = previous[row]?.pages[0];
      const after = current[row]?.pages[0];
      if (!before || !after || before.scale !== after.scale || current[row].pages.length !== 1)
        return;
      const inside = Math.max(0, visibleTop - top - pageFrame() / 2);
      const pageY = expandY(before, inside / before.scale);
      const placed = compactY(after, pageY) * after.scale + pageFrame() / 2;
      const viewOffset = toolbarHeight() - placed;
      tab.scrollPosition = { index: row, offset: -viewOffset };
      positionY = null;
      anchored += 1;
      list?.scrollToIndex({ index: row, viewPosition: 0, viewOffset, animated: false });
    });
  });

  const moveAcross = (x: number) => {
    scrollX.set(x);
    scroller?.scrollTo({ x, animated: false });
  };

  /** The across offset a layout change chose, which the width follower below leaves alone. */
  let placedWidth: number | null = null;
  let lastWidth = 0;
  effect(() => {
    const width = contentWidth();
    const shown = untracked(viewport).width;
    if (placedWidth === width) placedWidth = null;
    else if (lastWidth > 0 && width !== lastWidth && shown > 0) {
      const x = clamp(
        ((untracked(scrollX) + shown / 2) * width) / lastWidth - shown / 2,
        0,
        width - shown,
      );
      queueMicrotask(() => moveAcross(x));
    }
    lastWidth = width;
  });

  /** The reader's transform while a zoom or a layout change animates. */
  const motionScale = createAnimatedValue(1);
  const motionX = createAnimatedValue(0);
  const motionY = createAnimatedValue(0);
  const settle = () => {
    motionScale.set(1);
    motionX.set(0);
    motionY.set(0);
  };

  let glide = 0;
  let gliding = false;
  const stopGlide = () => {
    if (glide) cancelAnimationFrame(glide);
    glide = 0;
    gliding = false;
  };

  /** Glides the list so row `target`'s top ends `viewOffset` points down the viewport, as
   * Electron's `animatePageScroll`; the last frame scrolls to the row itself, which the list
   * resolves exactly whatever it has measured. */
  const glideTo = (target: number, viewOffset: number) => {
    stopGlide();
    const from = scrollY;
    const to = clamp(from + rowTop(rows(), position(), target) - viewOffset, 0, maxScrollY());
    if (Math.abs(to - from) < 0.5) {
      list?.scrollToIndex({ index: target, viewPosition: 0, viewOffset, animated: false });
      return;
    }
    gliding = true;
    let start: number | undefined;
    const tick = (now: number) => {
      start ??= now;
      const progress = Math.min(1, (now - start) / PAGE_JUMP_MS);
      if (progress < 1) {
        list?.scrollToOffset({
          offset: from + (to - from) * smoothstep(progress),
          animated: false,
        });
        glide = requestAnimationFrame(tick);
        return;
      }
      glide = 0;
      gliding = false;
      list?.scrollToIndex({ index: target, viewPosition: 0, viewOffset, animated: false });
    };
    glide = requestAnimationFrame(tick);
  };

  /** Scrolls by row and points into it rather than to a content offset: the list resolves it
   * natively, rows it has not measured yet included, and follows the row as they are measured. */
  const navigate = (
    index: number,
    offsetPt?: number,
    leftPt?: number,
    animate = false,
    align = { down: REVEAL_DOWN, across: REVEAL_ACROSS },
  ) => {
    noteProgrammaticScroll();
    const scale = pageScale();
    const count = pagesPerRow();
    const row = Math.floor(index / count);
    const size = untracked(props.doc).pages[index];
    const crop = untracked(pageCrop);
    const geometry = untracked(rows)[row]?.pages.find((page) => page.index === index);
    if (offsetPt !== undefined && geometry?.cuts?.length) offsetPt = compactY(geometry, offsetPt);
    if (offsetPt !== undefined && size) offsetPt -= crop.top * size.height;
    if (leftPt !== undefined && size) leftPt -= crop.left * size.width;
    const viewOffset =
      offsetPt === undefined
        ? toolbarHeight() + pageTopInset()
        : toolbarHeight() + align.down * visibleHeight() - pageFrame() / 2 - offsetPt * scale;
    if (animate && !reduceMotion() && !restoring && !untracked(backgroundThrottled))
      glideTo(row, viewOffset);
    else {
      stopGlide();
      list?.scrollToIndex({ index: row, viewPosition: 0, viewOffset, animated: false });
    }
    if (leftPt === undefined || !wide()) return;
    const left = pageLeft(rows(), contentWidth(), index, count) + pageFrame() / 2;
    moveAcross(
      clamp(
        left + leftPt * scale - align.across * viewport().width,
        0,
        contentWidth() - viewport().width,
      ),
    );
  };
  setPageNavigator(navigate);

  /** The reading position as Electron's `readingView` measures it: how far the current page's
   * top-left corner is above and left of the visible page area's, in fractions of the page;
   * measured on the uncropped page, so a crop change keeps the same line at the top. */
  const readView = (): ReadingView | null => {
    const doc = untracked(props.doc);
    const page = untracked(currentPage);
    const size = doc.pages[page];
    if (!size || untracked(viewport).width <= 0 || untracked(activeTab) !== tab) return null;
    const scale = untracked(pageScale);
    const count = untracked(pagesPerRow);
    const at = untracked(rows);
    const top = rowTop(at, position(), Math.floor(page / count)) + pageFrame() / 2;
    const left =
      pageLeft(at, untracked(contentWidth), page, count) + pageFrame() / 2 - untracked(scrollX);
    const fraction = (value: number) => Math.max(-16, Math.min(16, value));
    const crop = untracked(pageCrop);
    const geometry = at[Math.floor(page / count)]?.pages.find((each) => each.index === page);
    const shownPt = (untracked(toolbarHeight) - top) / scale;
    const topPt = geometry?.cuts?.length ? expandY(geometry, shownPt) : shownPt;
    return {
      page,
      offsetX: untracked(wide) ? fraction(crop.left - left / (size.width * scale)) : 0,
      offsetY: fraction(crop.top + topPt / size.height),
    };
  };
  setViewReader(readView);
  cleanup(() => releaseViewReader(readView));
  const placeView = (view: ReadingView) => {
    const size = untracked(props.doc).pages[view.page];
    if (!size) return;
    navigate(view.page, view.offsetY * size.height, view.offsetX * size.width, false, {
      down: 0,
      across: 0,
    });
  };

  /** A zoom, fit or pages-per-row change, kept in place and animated as Electron's reader does:
   * a zoom keeps the current page's top where it is and the point of it at the middle of the page
   * area, and scales the pages there (`startZoomMotion`); a fit keeps the line of the current
   * page at the top of the page area (`applyFit`); new pages per row put the current page's row at
   * the top (`go`). Fits and rows morph the current page from its old frame (`captureLayoutMotion`). */
  const changeLayout = (kind: LayoutChange, apply: () => void, animate = true) => {
    const doc = untracked(props.doc);
    const page = untracked(currentPage);
    const whole = doc.pages[page];
    const crop = untracked(pageCrop);
    const size = whole && croppedSize(whole, crop);
    const shown = untracked(viewport).width;
    if (!size || shown <= 0 || restoring) {
      batch(apply);
      return;
    }
    stopGlide();
    settle();
    noteProgrammaticScroll();
    const before = {
      scale: untracked(pageScale),
      count: untracked(pagesPerRow),
      rows: untracked(rows),
      width: untracked(contentWidth),
      x: untracked(scrollX),
    };
    const top0 = rowTop(before.rows, position(), Math.floor(page / before.count));
    const left0 = pageLeft(before.rows, before.width, page, before.count) - before.x;
    const width0 = size.width * before.scale + pageFrame();
    const height0 = size.height * before.scale + pageFrame();
    batch(apply);
    const scale = untracked(pageScale);
    const count = untracked(pagesPerRow);
    if (Math.abs(scale - before.scale) < 0.00001 && count === before.count) return;
    tab.scrollPosition = null;
    positionY = null;
    const after = buildRows(doc, scale, count, crop);
    const width = fullWidth(after, shown);
    const width1 = size.width * scale + pageFrame();
    const height1 = size.height * scale + pageFrame();
    const visibleTop = untracked(toolbarHeight);
    let top1: number;
    let left1: number;
    if (kind === 'rows') {
      top1 = visibleTop + pageGutter();
      left1 = pageGutter();
    } else {
      const lineY = kind === 'fit' ? Math.max(top0, visibleTop + pageTopInset()) : top0;
      top1 = lineY - ((lineY - top0) / height0) * height1;
      const pointX = clamp(shown / 2, left0, left0 + width0);
      left1 = pointX - ((pointX - left0) / width0) * width1;
    }
    const contentLeft = pageLeft(after, width, page, count);
    const x = clamp(contentLeft - left1, 0, width - shown);
    placedWidth = width;
    moveAcross(x);
    const row = Math.floor(page / count);
    list?.scrollToIndex({ index: row, viewPosition: 0, viewOffset: top1, animated: false });
    if (untracked(reduceMotion) || !animate) return;
    const ratio = width0 / width1;
    // The transform scales about the view's centre, as AppKit keeps it: mapping the page's new
    // frame onto its old one (`old = shift + ratio · new`) takes a translation of
    // `shift - centre · (1 - ratio)`, which shrinks with `1 - scale` as the scale reaches 1.
    const shiftX = left0 + x - ratio * contentLeft - (width / 2) * (1 - ratio);
    const shiftY = top0 - ratio * top1 - (untracked(viewport).height / 2) * (1 - ratio);
    if (kind === 'zoom') {
      const duration = zoomDuration(ratio);
      const frames = (end: number) =>
        ZOOM_OFFSETS.map((offset) => {
          const scaleAt = zoomScaleAt(ratio, offset);
          const share = Math.abs(1 - ratio) < 1e-6 ? 0 : (1 - scaleAt) / (1 - ratio);
          return { offset, value: end === 1 ? scaleAt : end * share };
        });
      void motionScale.keyframes(frames(1), { duration, easing: 'linear' });
      void motionX.keyframes(frames(shiftX), { duration, easing: 'linear' });
      void motionY.keyframes(frames(shiftY), { duration, easing: 'linear' });
    } else {
      const timing = { duration: LAYOUT_MS, easing: LAYOUT_EASING };
      void motionScale.keyframes([ratio, 1], timing);
      void motionX.keyframes([shiftX, 0], timing);
      void motionY.keyframes([shiftY, 0], timing);
    }
  };
  setLayoutChanger(changeLayout);

  /** A touchpad pinch, as Electron's `reader-pinch`: the pages follow the fingers at once and the
   * point under them stays under them, and the zoom is laid out and rendered when the gesture
   * ends (its `end` phase, or 160 ms without a pinch event, as Electron's `finishPinch`). While
   * the fingers move, the shown pages are only scaled about that point (the page images stretch
   * until they render again at the new size); the commit then sets the zoom (the fit gives way to
   * a manual zoom), puts the same point of the page under the fingers and drops the transform in
   * the same frame. */
  let pinchFactor = 1;
  let pinchPoint = { x: 0, y: 0 };
  let pinchFrame = 0;
  let pinchTimer: ReturnType<typeof setTimeout> | undefined;
  /** The factor the gesture may still take the zoom by, within the reader's zoom range. */
  const pinchRange = (factor: number) => {
    const before = untracked(pageScale);
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, before * factor)) / before;
  };
  /** Scales the shown pages by the gesture's factor about the fingers' point: the motion view
   * scales about its centre, so the point stays put with a translation of `(point - centre) ·
   * (1 - factor)`. */
  const previewPinch = () => {
    pinchFrame = 0;
    const factor = pinchRange(pinchFactor);
    const pointX = pinchPoint.x + untracked(scrollX);
    const centreX = untracked(contentWidth) / 2;
    const centreY = untracked(viewport).height / 2;
    motionScale.set(factor);
    motionX.set((pointX - centreX) * (1 - factor));
    motionY.set((pinchPoint.y - centreY) * (1 - factor));
  };
  /** Lays the gesture's zoom out with the point under the fingers kept, and drops the preview. */
  const commitPinch = () => {
    if (pinchFrame) cancelAnimationFrame(pinchFrame);
    pinchFrame = 0;
    clearTimeout(pinchTimer);
    pinchTimer = undefined;
    const factor = pinchRange(pinchFactor);
    pinchFactor = 1;
    const before = untracked(pageScale);
    const next = clampScale(before * factor);
    if (Math.abs(next - before) < 1e-6) {
      settle();
      return;
    }
    const count = untracked(pagesPerRow);
    const at = position();
    const pointY = pinchPoint.y;
    const pointX = pinchPoint.x + untracked(scrollX);
    const old = untracked(rows);
    let row = at.index;
    while (row + 1 < old.length && rowTop(old, at, row + 1) <= pointY) row += 1;
    const oldRowTop = rowTop(old, at, row);
    const oldWidth = untracked(contentWidth);
    const pages = old[row]?.pages ?? [];
    const page =
      pages.find((each) => {
        const left = pageLeft(old, oldWidth, each.index, count);
        return pointX <= left + shownWidth(each) * before + pageFrame();
      }) ?? pages[pages.length - 1];
    if (!page) {
      settle();
      return;
    }
    const yPt = (pointY - oldRowTop - pageFrame() / 2) / before;
    const xPt = (pointX - pageLeft(old, oldWidth, page.index, count) - pageFrame() / 2) / before;
    noteProgrammaticScroll();
    stopGlide();
    batch(() => {
      zoom.set(next);
      noteZoom(next);
      settle();
    });
    const offset = pointY - pageFrame() / 2 - yPt * next;
    tab.scrollPosition = { index: row, offset: -offset };
    positionY = null;
    list?.scrollToIndex({ index: row, viewPosition: 0, viewOffset: offset, animated: false });
    const width = untracked(contentWidth);
    const shown = untracked(viewport).width;
    if (width > shown + 0.5) {
      const left = pageLeft(untracked(rows), width, page.index, count) + pageFrame() / 2;
      placedWidth = width;
      moveAcross(clamp(left + xPt * next - pinchPoint.x, 0, width - shown));
    }
  };
  const pinch = (event: { position: { x: number; y: number }; delta: number; phase: string }) => {
    if (event.phase === 'end') {
      if (event.delta) pinchFactor = pinchRange(pinchFactor * (1 + event.delta));
      pinchPoint = event.position;
      commitPinch();
      return;
    }
    if (pinchFactor === 1 && event.phase === 'start') stopGlide();
    pinchFactor = pinchRange(pinchFactor * (1 + event.delta));
    pinchPoint = event.position;
    if (!pinchFrame) pinchFrame = requestAnimationFrame(previewPinch);
    clearTimeout(pinchTimer);
    pinchTimer = setTimeout(commitPinch, PINCH_IDLE_MS);
  };

  /** A page area resized while a fit holds (the window, the sidebar, full screen): the fit scale
   * follows, and the current page keeps its place as Electron's `applyFit` keeps it, without a
   * morph: its top stays where it is while it shows below the first line of the pages (under the
   * toolbar and the top gutter), else the line of it there stays there. */
  const resizeArea = (apply: () => void) => {
    const page = untracked(currentPage);
    const count = untracked(pagesPerRow);
    const row = Math.floor(page / count);
    const before = untracked(rows)[row]?.pages.find((each) => each.index === page);
    if (restoring || untracked(zoom) !== null || !before || untracked(activeTab) !== tab) {
      batch(apply);
      return;
    }
    const top0 = rowTop(untracked(rows), position(), row);
    batch(apply);
    const after = untracked(rows)[row]?.pages.find((each) => each.index === page);
    if (!after || Math.abs(after.scale - before.scale) < 0.00001) return;
    const height0 = shownHeight(before) * before.scale + pageFrame();
    const height1 = shownHeight(after) * after.scale + pageFrame();
    const lineY = Math.max(top0, untracked(toolbarHeight) + pageTopInset());
    const top1 = lineY - ((lineY - top0) / height0) * height1;
    stopGlide();
    noteProgrammaticScroll();
    tab.scrollPosition = { index: row, offset: -top1 };
    positionY = null;
    list?.scrollToIndex({ index: row, viewPosition: 0, viewOffset: top1, animated: false });
  };

  /** Where page `index`'s image is in the page area now, as the gallery's flight starts from:
   * from the row the list measured at the viewport's top, the rows above it laid out as the list
   * lays them, and the sideways scroll; `null` while the page is off screen (not mounted). */
  const frameOf =
    (geometry: {
      rows: PageRow[];
      count: number;
      width: number;
      x: number;
      at: ScrollPosition;
      shown: { width: number; height: number };
    }) =>
    (index: number): Frame | null => {
      const page = geometry.rows[Math.floor(index / geometry.count)]?.pages.find(
        (each) => each.index === index,
      );
      if (!page) return null;
      const frame = {
        x:
          pageLeft(geometry.rows, geometry.width, index, geometry.count) -
          geometry.x +
          pageFrame() / 2,
        y: rowTop(geometry.rows, geometry.at, Math.floor(index / geometry.count)) + pageFrame() / 2,
        width: shownWidth(page) * page.scale,
        height: shownHeight(page) * page.scale,
      };
      const visible =
        frame.x < geometry.shown.width &&
        frame.x + frame.width > 0 &&
        frame.y < geometry.shown.height &&
        frame.y + frame.height > 0;
      return visible ? frame : null;
    };
  const geometryNow = () => ({
    rows: untracked(rows),
    count: untracked(pagesPerRow),
    width: untracked(contentWidth),
    x: untracked(scrollX),
    at: position(),
    shown: untracked(viewport),
  });
  const owner = ++framesOwner;
  setReaderPageFrames((index) => frameOf(geometryNow())(index));
  pinchHandler = pinch;
  cleanup(() => {
    if (pinchHandler === pinch) pinchHandler = null;
    clearTimeout(pinchTimer);
    stopGlide();
    releaseLayoutChanger(changeLayout);
    // The gallery that replaces the pages asks where its page was after they unmount: leave
    // their last geometry for it, and clear it a second later unless another reader came.
    setReaderPageFrames(frameOf(geometryNow()));
    setTimeout(() => {
      if (framesOwner === owner) setReaderPageFrames(null);
    }, 1000);
  });

  let edge: { pageY: number; onScroll?: (deltaY: number) => void } | null = null;
  let areaTop: number | null = null;
  let frame = 0;
  const edgeStep = () => {
    frame = 0;
    if (!edge || areaTop === null) return;
    const top = areaTop + toolbarHeight();
    const bottom = areaTop + viewport().height;
    const y = edge.pageY;
    const speed =
      y < top + EDGE
        ? -Math.min(EDGE_SPEED, (top + EDGE - y) / 3)
        : y > bottom - EDGE
          ? Math.min(EDGE_SPEED, (y - bottom + EDGE) / 3)
          : 0;
    const next = clamp(scrollY + speed, 0, maxScrollY());
    const delta = next - scrollY;
    if (!delta) return;
    scrollY = next;
    list?.scrollToOffset({ offset: next, animated: false });
    edge.onScroll?.(delta);
    frame = requestAnimationFrame(edgeStep);
  };
  setEdgeScroller((pageY, onScroll) => {
    if (pageY === null) {
      edge = null;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      return;
    }
    edge = { pageY, onScroll };
    if (frame) return;
    if (areaTop !== null) {
      frame = requestAnimationFrame(edgeStep);
      return;
    }
    void area?.measure().then((measured) => {
      areaTop = measured?.pagePosition.y ?? 0;
      if (edge && !frame) frame = requestAnimationFrame(edgeStep);
    });
  });

  /** Scrolls the pages by `deltaY` down and `deltaX` across, at once, as Chromium does for the
   * keys Electron's reader leaves to it. */
  const scrollPagesBy = (deltaY: number, deltaX = 0) => {
    stopGlide();
    if (deltaY) {
      const next = clamp(scrollY + deltaY, 0, maxScrollY());
      if (next !== scrollY) {
        scrollY = next;
        list?.scrollToOffset({ offset: next, animated: false });
      }
    }
    if (deltaX && wide())
      moveAcross(clamp(untracked(scrollX) + deltaX, 0, contentWidth() - viewport().width));
  };
  setPageWheelScroller(scrollPagesBy);
  cleanup(() => releasePageWheelScroller(scrollPagesBy));
  /** Space and Shift+Space page by 87.5 % of the visible pages and the arrows step 40 points,
   * Chromium's native scrolling, which Electron's reader keeps for these keys. */
  cleanup(
    keymap.bind(
      {
        space: () => scrollPagesBy(SCROLL_PAGE * visibleHeight()),
        'shift+space': () => scrollPagesBy(-SCROLL_PAGE * visibleHeight()),
      },
      { when: 'notEditing' },
    ),
  );
  /** The arrows, let go while a focused control (a thumbnail, the sidebar's edge) holds them. */
  effect(() => {
    if (arrowKeysHeld() > 0) return;
    return keymap.bind(
      {
        down: () => scrollPagesBy(SCROLL_STEP),
        up: () => scrollPagesBy(-SCROLL_STEP),
        right: () => scrollPagesBy(0, SCROLL_STEP),
        left: () => scrollPagesBy(0, -SCROLL_STEP),
      },
      { when: 'notEditing' },
    );
  });

  /** The page the reader shows: in the last row whose top is above a line a quarter down the
   * pages, counted from where the list says its viewport starts; the current page while it is in
   * that row (a search match or a jump on the row's second page keeps it), else the row's first. */
  const pageAt = (at: ScrollPosition) => {
    const line = toolbarHeight() + pageTopInset() + 0.25 * visibleHeight();
    let index = at.index;
    let top = -at.offset;
    while (index + 1 < rows().length && top + rowStep(rows(), index) <= line) {
      top += rowStep(rows(), index);
      index += 1;
    }
    const count = pagesPerRow();
    const current = untracked(currentPage);
    return Math.floor(current / count) === index ? current : index * count;
  };

  /** Pages wider than the page area put the list's scroll bar at the right of their full width;
   * this inset brings it back to the right edge of the page area as the pages scroll sideways. */
  const barInset = () => (wide() ? Math.max(0, contentWidth() - viewport().width - scrollX()) : 0);
  const controlWheel = createControlWheel(() => pinch);

  return (
    <View
      testID="page-area"
      ref={(node) => (area = node)}
      onPinch={pinch}
      onMouseMove={(event) => {
        notePointer(event.pagePosition.y);
        controlWheel.noteModifiers(event);
        noteParagraphPointer(event);
      }}
      class="flex-1"
      style={{ backgroundColor: fills.pageArea }}
      onLayout={(event) => {
        areaTop = null;
        resizeArea(() => {
          viewport.set({ width: event.bounds.size.width, height: event.bounds.size.height });
          pageAreaWidth.set(event.bounds.size.width);
          pageAreaHeight.set(event.bounds.size.height);
        });
      }}
    >
      <TitlebarWash surface="page" />
      <If when={viewport().width > 0}>
        <Scroll
          testID="pages-across"
          ref={(node) => (scroller = node)}
          horizontal
          scrollable={wide()}
          class="flex-1"
          onScroll={(event) => scrollX.set(event.offset.x)}
        >
          <View
            testID="pages-motion"
            style={{
              width: contentWidth(),
              height: viewport().height,
              translate: [motionX, motionY],
              scale: motionScale,
            }}
          >
            <List
              testID="pages"
              ref={(node) => (list = node)}
              class="flex-1"
              each={rows()}
              keyExtractor={(row) => row.key}
              estimatedItemSize={typicalHeight(rows())}
              scrollbarInset={{ right: barInset() }}
              onLayout={() => {
                if (!restoring) return;
                restoring = false;
                const at = tab.scrollPosition;
                if (startView) placeView(startView);
                else if (at)
                  list?.scrollToIndex({
                    index: at.index,
                    viewOffset: -at.offset,
                    animated: false,
                  });
                else navigate(startPage);
              }}
              contentStyle={{
                paddingTop: toolbarHeight() + pageTopInset(),
                paddingBottom: pageGutter(),
                paddingHorizontal: pageGutter(),
                gap: pageGutter(),
                alignItems: 'center',
              }}
              onScrollDragStart={stopGlide}
              smoothWheel={preferences().forceSmoothScrolling}
              onScroll={(event) => {
                scrollY = event.offset.y;
                eventMaxY = Math.max(0, event.contentSize.height - event.size.height);
                if (restoring) return;
                tools.reveal();
                if (!gliding) noteUserScroll(event.offset.y);
                const end =
                  event.offset.y > 0 &&
                  event.offset.y + event.size.height >= event.contentSize.height - 1;
                const ticket = ++measuring;
                const y = scrollY;
                const anchor = anchored;
                void list?.measureScrollPosition().then((at) => {
                  if (!at || ticket !== measuring) return;
                  if (anchor === anchored) {
                    tab.scrollPosition = at;
                    positionY = y;
                  }
                  if (gliding || untracked(activeTab) !== tab) return;
                  const shown = end ? props.doc().pages.length - 1 : pageAt(position());
                  showPage(shown);
                  noteCurrentPage(shown);
                  scrollTick.update((count) => count + 1);
                });
              }}
            >
              {(row) => (
                <View
                  style={{ flexDirection: 'row', alignItems: 'flex-start', gap: pageGutter() }}
                  onWheel={controlWheel.rowWheel() ?? paragraphRowWheel()}
                >
                  {[0, 1, 2, 3].map((slot) => (
                    <If when={row().pages[slot]}>{(page) => <PageView page={page} />}</If>
                  ))}
                </View>
              )}
            </List>
          </View>
        </Scroll>
      </If>
      <FloatingTools pageCount={() => props.doc().pages.length} visibility={tools} />
      <ReturnPill />
      <ReaderKeys />
      <SearchBar doc={props.doc} />
    </View>
  );
}

/** A touchpad pinch event as the vertical reader hears it. */
export interface ReaderPinch {
  position: { x: number; y: number };
  delta: number;
  phase: 'start' | 'move' | 'end';
}

let pinchHandler: ((event: ReaderPinch) => void) | null = null;

/** Sends a pinch to the reader showing now (vertical or horizontal), as the touchpad does over its pages
 * (`position` in page-area points): for tests and harnesses, which cannot pinch a touchpad. */
export function pinchReader(event: ReaderPinch): void {
  (pinchHandler ?? horizontalPinch)?.(event);
}

export function ReaderView(props: { doc: () => PdfInfo }) {
  watchImmersiveHeader();
  watchSearchReturn();
  watchActivity();
  const width = signal(0);
  const sidebarWidth = () => sidebarWidthIn(width());
  const inGallery = () => viewMode() === 'gallery';
  setPageAreaLeft(() => (sidebarVisible() ? sidebarWidth() : 0));
  return (
    <View class="flex-1 flex-row" onLayout={(event) => width.set(event.bounds.size.width)}>
      <If when={sidebarVisible()}>
        <View
          class="flex-row"
          style={{
            zIndex: 2,
            opacity: inGallery() ? 0 : 1,
            pointerEvents: inGallery() ? 'none' : 'auto',
          }}
        >
          <Sidebar doc={props.doc} width={sidebarWidth} />
        </View>
      </If>
      <If
        when={inGallery()}
        else={
          <If when={readingDirection() === 'horizontal'} else={<PageArea doc={props.doc} />}>
            <HorizontalPages doc={props.doc} />
          </If>
        }
      >
        <View class="absolute" style={{ left: 0, top: 0, right: 0, bottom: 0 }}>
          <GalleryView doc={props.doc} />
        </View>
      </If>
      <CropDialog />
      <CompareView />
      <CornerAnchor />
    </View>
  );
}
