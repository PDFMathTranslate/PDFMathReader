import {
  batch,
  cleanup,
  computed,
  createAnimatedValue,
  List,
  type ListRef,
  Scroll,
  type ScrollRef,
  signal,
  untracked,
  View,
} from 'nsh';
import { reducedMotion as reduceMotion } from '../shell/motion';
import type { PdfInfo } from 'pdf-native';
import { setReaderPageFrames } from '../gallery/flight';
import { ReaderKeys } from '../navigation/commands';
import { noteCurrentPage } from '../navigation/history';
import { noteProgrammaticScroll, notePointer, noteUserScroll } from '../navigation/immersive';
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
  releaseLayoutChanger,
  releaseViewReader,
  scrollTick,
  setEdgeScroller,
  setPageWheelScroller,
  releasePageWheelScroller,
  setLayoutChanger,
  setPageNavigator,
  setViewReader,
  showPage,
  toolbarHeight,
  noteZoom,
} from '../session';
import { preferences } from '../settings/preferences';
import { pageFrame, pageGutter, pageTopInset } from '../aids/display';
import { fills } from '../shell/theme';
import { TitlebarWash } from '../shell/TitlebarWash';
import { croppedSize } from './crop-geometry';
import { createToolsVisibility, FloatingTools } from './FloatingTools';
import { PageView } from './PageView';
import { createControlWheel } from './control-wheel';
import { noteParagraphPointer, paragraphRowWheel } from '../translation/paragraphWheel';

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(Math.max(low, high), value));

/** How long after its last event a pinch counts as over when no `end` comes. */
const PINCH_IDLE_MS = 160;
const LAYOUT_MS = 300;
const LAYOUT_EASING: [number, number, number, number] = [0.22, 0.75, 0.2, 1];

/** The horizontal reader's pinch handler while it shows, for `pinchReader`. */
export let pinchHandler:
  ((event: { position: { x: number; y: number }; delta: number; phase: string }) => void) | null =
  null;

/** Where a revealed point lands, as in the vertical reader: 35% down and a quarter across. */
const REVEAL = { down: 0.35, across: 0.25 };

/** Electron's View › Layout › Horizontal (`buildReaderLayout` with `direction: 'horizontal'`):
 * one page per column, a gutter apart, each centred in the height of the tallest page, scrolling
 * sideways. Pages taller than the page area (Fit Width) scroll up and down too. The reader keeps
 * the vertical reader's services: page jumps, reading views, zoom and fit changes kept at the
 * current page, the floating tools, the return capsule and the search bar. */
export function HorizontalPages(props: { doc: () => PdfInfo }) {
  let list: ListRef | undefined;
  let scroller: ScrollRef | undefined;
  const tab = untracked(activeTab);
  const startView: ReadingView = tab.pendingView ?? {
    page: untracked(currentPage),
    offsetX: 0,
    offsetY: 0,
  };
  tab.pendingView = null;
  let restoring = true;
  const viewport = signal({ width: 0, height: 0 });
  const scrollY = signal(0);
  let scrollX = 0;
  let measuring = 0;
  const tools = createToolsVisibility();

  const sizes = computed(() => {
    const scale = pageScale();
    const crop = pageCrop();
    return props.doc().pages.map((page) => {
      const shown = croppedSize(page, crop);
      return {
        width: shown.width * scale + pageFrame(),
        height: shown.height * scale + pageFrame(),
      };
    });
  });
  /** The tallest page with its frame: the height every column is laid out in. */
  const band = computed(() => Math.max(0, ...sizes().map((size) => size.height)));
  const top = () => toolbarHeight() + pageTopInset();
  const contentHeight = computed(() => Math.max(viewport().height, top() + band() + pageGutter()));
  const tall = () => contentHeight() > viewport().height + 0.5;
  const typical = computed(() => {
    const widths = sizes()
      .map((size) => size.width + pageGutter())
      .sort((a, b) => a - b);
    return widths[Math.floor(widths.length / 2)] ?? 600;
  });
  const visibleHeight = () => Math.max(0, viewport().height - toolbarHeight());

  /** The left edge of column `index`'s page frame, in points from the list's viewport start,
   * when the list starts at column `at.index`, `at.offset` points in. */
  const columnLeft = (at: { index: number; offset: number }, index: number) => {
    let left = -at.offset;
    for (let column = at.index; column < index; column++)
      left += (sizes()[column]?.width ?? 0) + pageGutter();
    for (let column = index; column < at.index; column++)
      left -= (sizes()[column]?.width ?? 0) + pageGutter();
    return left;
  };
  let position = { index: startView.page, offset: -pageGutter() };

  const moveDown = (y: number) => {
    scrollY.set(y);
    scroller?.scrollTo({ y, animated: false });
  };

  const navigate = (
    index: number,
    offsetPt?: number,
    leftPt?: number,
    animate = false,
    align = REVEAL,
  ) => {
    const doc = untracked(props.doc);
    const page = doc.pages[index];
    if (!page) return;
    noteProgrammaticScroll();
    const scale = untracked(pageScale);
    const crop = untracked(pageCrop);
    const shownTop = (untracked(band) - (untracked(sizes)[index]?.height ?? 0)) / 2;
    const across =
      leftPt === undefined
        ? pageGutter()
        : align.across * untracked(viewport).width -
          pageFrame() / 2 -
          (leftPt - crop.left * page.width) * scale;
    const glide = animate && !untracked(reduceMotion) && !restoring;
    list?.scrollToIndex({ index, viewPosition: 0, viewOffset: across, animated: glide });
    if (!untracked(tall)) return;
    const y =
      offsetPt === undefined
        ? 0
        : top() +
          shownTop +
          pageFrame() / 2 +
          (offsetPt - crop.top * page.height) * scale -
          toolbarHeight() -
          align.down * visibleHeight();
    moveDown(clamp(y, 0, untracked(contentHeight) - untracked(viewport).height));
  };
  setPageNavigator(navigate);

  const readView = (): ReadingView | null => {
    const doc = untracked(props.doc);
    const index = untracked(currentPage);
    const page = doc.pages[index];
    if (!page || untracked(viewport).width <= 0 || untracked(activeTab) !== tab) return null;
    const scale = untracked(pageScale);
    const crop = untracked(pageCrop);
    const left = columnLeft(position, index) + pageFrame() / 2;
    const pageTop =
      top() +
      (untracked(band) - (untracked(sizes)[index]?.height ?? 0)) / 2 +
      pageFrame() / 2 -
      untracked(scrollY);
    return {
      page: index,
      offsetX: clamp(crop.left - left / (page.width * scale), -16, 16),
      offsetY: untracked(tall)
        ? clamp(crop.top + (untracked(toolbarHeight) - pageTop) / (page.height * scale), -16, 16)
        : 0,
    };
  };
  setViewReader(readView);
  const placeView = (view: ReadingView) => {
    const page = untracked(props.doc).pages[view.page];
    if (!page) return;
    navigate(view.page, view.offsetY * page.height, view.offsetX * page.width, false, {
      down: 0,
      across: 0,
    });
  };

  const motionScale = createAnimatedValue(1);
  const motionX = createAnimatedValue(0);
  const motionY = createAnimatedValue(0);
  const settle = () => {
    motionScale.set(1);
    motionX.set(0);
    motionY.set(0);
  };

  /** Keep the active page's frame in place while the new horizontal layout commits, then morph
   * the old frame into the new one. This is the same snapshot-style transition used by Electron
   * for fit and layout changes, expressed as a transform because native views have no DOM clone. */
  const changeLayout = (kind: LayoutChange, apply: () => void, animate = true) => {
    const view = readView();
    if (!view || restoring || untracked(viewport).width <= 0) {
      batch(apply);
      return;
    }
    const page = untracked(props.doc).pages[view.page];
    if (!page) {
      batch(apply);
      return;
    }
    settle();
    noteProgrammaticScroll();
    const crop = untracked(pageCrop);
    const beforeScale = untracked(pageScale);
    const beforeSize = untracked(sizes)[view.page];
    const beforeX = columnLeft(position, view.page);
    const beforeY =
      top() +
      (untracked(band) - (beforeSize?.height ?? 0)) / 2 +
      pageFrame() / 2 -
      untracked(scrollY);
    batch(apply);
    const afterScale = untracked(pageScale);
    if (Math.abs(afterScale - beforeScale) < 0.00001 && kind !== 'fit') return;
    placeView(view);
    const afterSize = untracked(sizes)[view.page];
    if (!afterSize) return;
    const afterX = pageFrame() / 2 - (view.offsetX - crop.left) * page.width * afterScale;
    const afterY = toolbarHeight() - (view.offsetY - crop.top) * page.height * afterScale;
    if (untracked(reduceMotion) || !animate) return;
    const ratio = (beforeSize?.width ?? 1) / Math.max(1, afterSize.width);
    const shiftX = beforeX - ratio * afterX - (untracked(viewport).width / 2) * (1 - ratio);
    const shiftY = beforeY - ratio * afterY - (untracked(viewport).height / 2) * (1 - ratio);
    void motionScale.keyframes([ratio, 1], { duration: LAYOUT_MS, easing: LAYOUT_EASING });
    void motionX.keyframes([shiftX, 0], { duration: LAYOUT_MS, easing: LAYOUT_EASING });
    void motionY.keyframes([shiftY, 0], { duration: LAYOUT_MS, easing: LAYOUT_EASING });
  };
  setLayoutChanger(changeLayout);

  /** A touchpad pinch, as in the vertical reader: while the fingers move the pages are only
   * scaled about the point under them; when the gesture ends (or 160 ms after its last event)
   * the zoom is laid out with that point of its page kept under the fingers. */
  let pinchFactor = 1;
  let pinchPoint = { x: 0, y: 0 };
  let pinchFrame = 0;
  let pinchTimer: ReturnType<typeof setTimeout> | undefined;
  const pinchRange = (factor: number) => {
    const before = untracked(pageScale);
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, before * factor)) / before;
  };
  /** The content view scales about its centre, so the point stays with a translation of
   * `(point - centre) · (1 - factor)`, the point measured in the content (scrolled down). */
  const previewPinch = () => {
    pinchFrame = 0;
    const factor = pinchRange(pinchFactor);
    const centreX = untracked(viewport).width / 2;
    const centreY = untracked(contentHeight) / 2;
    motionScale.set(factor);
    motionX.set((pinchPoint.x - centreX) * (1 - factor));
    motionY.set((pinchPoint.y + untracked(scrollY) - centreY) * (1 - factor));
  };
  const commitPinch = () => {
    if (pinchFrame) cancelAnimationFrame(pinchFrame);
    pinchFrame = 0;
    clearTimeout(pinchTimer);
    pinchTimer = undefined;
    const factor = pinchRange(pinchFactor);
    pinchFactor = 1;
    const before = untracked(pageScale);
    const next = clampScale(before * factor);
    const doc = untracked(props.doc);
    if (Math.abs(next - before) < 1e-6) {
      settle();
      return;
    }
    let index = position.index;
    while (
      index + 1 < doc.pages.length &&
      columnLeft(position, index + 1) - pageGutter() / 2 <= pinchPoint.x
    )
      index += 1;
    while (index > 0 && columnLeft(position, index) - pageGutter() / 2 > pinchPoint.x) index -= 1;
    const page = doc.pages[index];
    if (!page) {
      settle();
      return;
    }
    const crop = untracked(pageCrop);
    const pageTop =
      top() +
      (untracked(band) - (untracked(sizes)[index]?.height ?? 0)) / 2 +
      pageFrame() / 2 -
      untracked(scrollY);
    const xPt =
      (pinchPoint.x - columnLeft(position, index) - pageFrame() / 2) / before +
      crop.left * page.width;
    const yPt = (pinchPoint.y - pageTop) / before + crop.top * page.height;
    batch(() => {
      zoom.set(next);
      noteZoom(next);
      settle();
    });
    const shownWidth = untracked(viewport).width;
    navigate(index, yPt, xPt, false, {
      across: shownWidth > 0 ? pinchPoint.x / shownWidth : REVEAL.across,
      down:
        visibleHeight() > 0
          ? (pinchPoint.y - untracked(toolbarHeight)) / visibleHeight()
          : REVEAL.down,
    });
  };
  const pinch = (event: { position: { x: number; y: number }; delta: number; phase: string }) => {
    if (event.delta) pinchFactor = pinchRange(pinchFactor * (1 + event.delta));
    pinchPoint = event.position;
    if (event.phase === 'end') {
      commitPinch();
      return;
    }
    if (!pinchFrame) pinchFrame = requestAnimationFrame(previewPinch);
    clearTimeout(pinchTimer);
    pinchTimer = setTimeout(commitPinch, PINCH_IDLE_MS);
  };
  pinchHandler = pinch;
  const controlWheel = createControlWheel(() => pinch);
  setEdgeScroller(null);
  /** What a wheel over an overflowing translation leaves scrolls the pages as the native wheel
   * would: down through the outer scroll view while the pages are taller than the area, across
   * through the page list. */
  const wheelPages = (deltaY: number, deltaX: number) => {
    if (deltaY && untracked(tall))
      moveDown(
        clamp(
          untracked(scrollY) + deltaY,
          0,
          untracked(contentHeight) - untracked(viewport).height,
        ),
      );
    if (deltaX) list?.scrollToOffset({ offset: Math.max(0, scrollX + deltaX), animated: false });
  };
  setPageWheelScroller(wheelPages);
  cleanup(() => releasePageWheelScroller(wheelPages));
  setReaderPageFrames(null);
  cleanup(() => {
    if (pinchHandler === pinch) pinchHandler = null;
    clearTimeout(pinchTimer);
    tab.pendingView = readView();
    releaseViewReader(readView);
    releaseLayoutChanger(changeLayout);
  });

  /** The page the reader shows: the last column whose left edge is left of a line a quarter
   * across the page area, as the vertical reader takes the row a quarter down. */
  const pageAt = (at: { index: number; offset: number }) => {
    const line = 0.25 * viewport().width;
    let index = at.index;
    while (index + 1 < sizes().length && columnLeft(at, index + 1) <= line) index += 1;
    return index;
  };

  return (
    <View
      testID="page-area"
      onPinch={pinch}
      onMouseMove={(event) => {
        notePointer(event.pagePosition.y);
        controlWheel.noteModifiers(event);
        noteParagraphPointer(event);
      }}
      class="flex-1"
      style={{ backgroundColor: fills.pageArea }}
      onLayout={(event) => {
        const apply = () => {
          viewport.set({ width: event.bounds.size.width, height: event.bounds.size.height });
          pageAreaWidth.set(event.bounds.size.width);
          pageAreaHeight.set(event.bounds.size.height);
        };
        const resizesFit = !restoring && untracked(zoom) === null && untracked(activeTab) === tab;
        const before = resizesFit ? untracked(pageScale) : null;
        const view = resizesFit ? readView() : null;
        batch(apply);
        if (view && Math.abs(untracked(pageScale) - (before ?? 0)) > 0.00001) placeView(view);
      }}
    >
      <TitlebarWash surface="page" />
      <If when={viewport().width > 0}>
        <Scroll
          testID="pages-down"
          ref={(node) => (scroller = node)}
          scrollable={tall()}
          class="flex-1"
          onScroll={(event) => scrollY.set(event.offset.y)}
        >
          <View
            testID="pages-motion"
            style={{
              width: viewport().width,
              height: contentHeight(),
              translate: [motionX, motionY],
              scale: motionScale,
            }}
          >
            <List
              testID="pages"
              ref={(node) => (list = node)}
              horizontal
              smoothWheel={preferences().forceSmoothScrolling}
              class="flex-1"
              each={props.doc().pages.map((_, index) => index)}
              keyExtractor={(index) => `${props.doc().id}:${index}`}
              estimatedItemSize={typical()}
              contentStyle={{ paddingHorizontal: pageGutter(), gap: pageGutter() }}
              onLayout={() => {
                if (!restoring) return;
                restoring = false;
                placeView(startView);
              }}
              onScroll={(event) => {
                scrollX = event.offset.x;
                if (restoring) return;
                tools.reveal();
                noteUserScroll(scrollX);
                const end =
                  event.offset.x > 0 &&
                  event.offset.x + event.size.width >= event.contentSize.width - 1;
                const ticket = ++measuring;
                void list?.measureScrollPosition().then((at) => {
                  if (!at || ticket !== measuring) return;
                  position = at;
                  if (untracked(activeTab) !== tab) return;
                  const shown = end ? props.doc().pages.length - 1 : pageAt(at);
                  showPage(shown);
                  noteCurrentPage(shown);
                  scrollTick.update((count) => count + 1);
                });
              }}
            >
              {(index) => (
                <View
                  style={{
                    paddingTop: top() + (band() - (sizes()[index()]?.height ?? 0)) / 2,
                  }}
                  onWheel={controlWheel.rowWheel() ?? paragraphRowWheel()}
                >
                  <PageView
                    page={() => ({
                      docId: props.doc().id,
                      index: index(),
                      widthPt: props.doc().pages[index()].width,
                      heightPt: props.doc().pages[index()].height,
                      scale: pageScale(),
                      crop: pageCrop(),
                    })}
                  />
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
