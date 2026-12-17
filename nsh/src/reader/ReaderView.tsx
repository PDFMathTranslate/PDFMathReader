import {
  computed,
  effect,
  List,
  type ListRef,
  Scroll,
  type ScrollRef,
  signal,
  untracked,
  View,
  type ViewRef,
} from 'nsh';
import type { PdfInfo } from 'pdf-native';
import { GalleryView } from '../gallery/GalleryView';
import { SearchBar } from '../search/SearchBar';
import {
  activeTab,
  currentPage,
  PAGE_FRAME,
  pageAreaWidth,
  pageScale,
  type ScrollPosition,
  pageStep,
  setEdgeScroller,
  setPageNavigator,
  showPage,
  sidebarVisible,
  toolbarHeight,
} from '../session';
import { Sidebar } from '../shell/Sidebar';
import { fills, PAGE_GUTTER } from '../shell/theme';
import { createToolsVisibility, FloatingTools } from './FloatingTools';
import { viewMode } from './mode';
import { PageView } from './PageView';
import type { PageGeometry } from './types';

/** How near the page area's top or bottom edge a selection drag scrolls, and how fast at most
 * (points per frame), as Electron's text-layer selection does. */
const EDGE = 48;
const EDGE_SPEED = 24;
/** Where a revealed point lands: 35% down the page area and a quarter across, as in Electron. */
const REVEAL_DOWN = 0.35;
const REVEAL_ACROSS = 0.25;

interface PageRow extends PageGeometry {
  key: string;
}

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(Math.max(low, high), value));

function PageArea(props: { doc: () => PdfInfo }) {
  let list: ListRef | undefined;
  let scroller: ScrollRef | undefined;
  let area: ViewRef | undefined;
  const tab = untracked(activeTab);
  const startPage = untracked(currentPage);
  let restoring = tab.scrollPosition !== null || startPage > 0;
  let scrollY = 0;
  let eventMaxY: number | null = null;
  let measuring = 0;
  let scrollX = 0;
  const viewport = signal({ width: 0, height: 0 });
  const tools = createToolsVisibility();
  const rows = computed<PageRow[]>(() =>
    props.doc().pages.map((size, index) => ({
      key: `${props.doc().id}:${index}`,
      docId: props.doc().id,
      index,
      widthPt: size.width,
      heightPt: size.height,
      scale: pageScale(),
    })),
  );
  const visibleHeight = () => Math.max(0, viewport().height - toolbarHeight());
  /** The pages' width with their gutters: wider than the page area, the pages scroll sideways. */
  const contentWidth = computed(() => {
    const widest = Math.max(...props.doc().pages.map((page) => page.width), 0);
    return Math.max(viewport().width, widest * pageScale() + PAGE_FRAME + 2 * PAGE_GUTTER);
  });
  const wide = () => contentWidth() > viewport().width + 0.5;
  /** The list's last scroll offset as it reported it, else the length of the measured pages. */
  const maxScrollY = () => {
    if (eventMaxY !== null) return eventMaxY;
    let length = toolbarHeight() + PAGE_GUTTER;
    for (let index = 0; index < rows().length; index++) length += pageStep(props.doc(), index);
    return Math.max(0, length - viewport().height);
  };

  let lastWidth = 0;
  effect(() => {
    const width = contentWidth();
    const shown = untracked(viewport).width;
    if (lastWidth > 0 && width !== lastWidth && shown > 0) {
      const x = clamp(((scrollX + shown / 2) * width) / lastWidth - shown / 2, 0, width - shown);
      scrollX = x;
      queueMicrotask(() => scroller?.scrollTo({ x, animated: false }));
    }
    lastWidth = width;
  });

  /** Scrolls by page and points into it rather than to a content offset: the list resolves it
   * natively, rows it has not measured yet included, and follows the page as they are measured. */
  const navigate = (index: number, offsetPt?: number, leftPt?: number) => {
    const scale = pageScale();
    const viewOffset =
      offsetPt === undefined
        ? toolbarHeight() + PAGE_GUTTER
        : toolbarHeight() + REVEAL_DOWN * visibleHeight() - PAGE_FRAME / 2 - offsetPt * scale;
    list?.scrollToIndex({ index, viewPosition: 0, viewOffset, animated: false });
    const page = props.doc().pages[index];
    if (leftPt === undefined || !page || !wide()) return;
    const left = (contentWidth() - page.width * scale - PAGE_FRAME) / 2 + PAGE_FRAME / 2;
    const x = clamp(
      left + leftPt * scale - REVEAL_ACROSS * viewport().width,
      0,
      contentWidth() - viewport().width,
    );
    scrollX = x;
    scroller?.scrollTo({ x, animated: false });
  };
  setPageNavigator(navigate);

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

  /** The page the reader shows: the last one whose top is above a line a quarter down the pages,
   * counted from where the list says its viewport starts. */
  const pageAt = (position: ScrollPosition) => {
    const line = toolbarHeight() + PAGE_GUTTER + 0.25 * visibleHeight();
    let index = position.index;
    let top = -position.offset;
    while (index + 1 < rows().length && top + pageStep(props.doc(), index) <= line) {
      top += pageStep(props.doc(), index);
      index += 1;
    }
    return index;
  };

  return (
    <View
      testID="page-area"
      ref={(node) => (area = node)}
      class="flex-1"
      style={{ backgroundColor: fills.pageArea }}
      onLayout={(event) => {
        areaTop = null;
        viewport.set({ width: event.bounds.size.width, height: event.bounds.size.height });
        pageAreaWidth.set(event.bounds.size.width);
      }}
    >
      <If when={viewport().width > 0}>
        <Scroll
          testID="pages-across"
          ref={(node) => (scroller = node)}
          horizontal
          scrollable={wide()}
          class="flex-1"
          onScroll={(event) => (scrollX = event.offset.x)}
        >
          <View style={{ width: contentWidth(), height: viewport().height }}>
            <List
              testID="pages"
              ref={(node) => (list = node)}
              class="flex-1"
              each={rows()}
              keyExtractor={(row) => row.key}
              estimatedItemSize={800}
              onLayout={() => {
                if (!restoring) return;
                restoring = false;
                const position = tab.scrollPosition;
                if (position)
                  list?.scrollToIndex({
                    index: position.index,
                    viewOffset: -position.offset,
                    animated: false,
                  });
                else navigate(startPage);
              }}
              contentStyle={{
                paddingTop: toolbarHeight() + PAGE_GUTTER,
                paddingBottom: PAGE_GUTTER,
                paddingHorizontal: PAGE_GUTTER,
                gap: PAGE_GUTTER,
                alignItems: 'center',
              }}
              onScroll={(event) => {
                scrollY = event.offset.y;
                eventMaxY = Math.max(0, event.contentSize.height - event.size.height);
                if (restoring) return;
                tools.reveal();
                const end =
                  event.offset.y > 0 &&
                  event.offset.y + event.size.height >= event.contentSize.height - 1;
                const ticket = ++measuring;
                void list?.measureScrollPosition().then((position) => {
                  if (!position || ticket !== measuring) return;
                  tab.scrollPosition = position;
                  if (untracked(activeTab) === tab)
                    showPage(end ? rows().length - 1 : pageAt(position));
                });
              }}
            >
              {(row) => <PageView page={row} />}
            </List>
          </View>
        </Scroll>
      </If>
      <FloatingTools pageCount={() => props.doc().pages.length} visibility={tools} />
      <SearchBar doc={props.doc} />
    </View>
  );
}

export function ReaderView(props: { doc: () => PdfInfo }) {
  const width = signal(0);
  const sidebarWidth = () => (width() > 0 && width() < 900 ? 190 : 210);
  return (
    <View class="flex-1 flex-row" onLayout={(event) => width.set(event.bounds.size.width)}>
      <If when={sidebarVisible()}>
        <Sidebar doc={props.doc} width={sidebarWidth} />
      </If>
      <If when={viewMode() === 'gallery'} else={<PageArea doc={props.doc} />}>
        <GalleryView doc={props.doc} />
      </If>
    </View>
  );
}
