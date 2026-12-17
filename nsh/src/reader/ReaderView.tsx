import { computed, List, type ListRef, signal, untracked, View } from 'nsh';
import type { PdfInfo } from 'pdf-native';
import { GalleryView } from '../gallery/GalleryView';
import { SearchBar } from '../search/SearchBar';
import {
  activeTab,
  pageAreaWidth,
  pageScale,
  setPageNavigator,
  showPage,
  sidebarVisible,
  TAB_BAR_HEIGHT,
  tabBarVisible,
  toolbarHeight,
} from '../session';
import { Sidebar } from '../shell/Sidebar';
import { fills, PAGE_GUTTER, SEPARATOR } from '../shell/theme';
import { createToolsVisibility, FloatingTools } from './FloatingTools';
import { viewMode } from './mode';
import { PageView } from './PageView';
import type { PageGeometry } from './types';

const PAGE_FRAME = 2;

interface PageRow extends PageGeometry {
  key: string;
}

function PageArea(props: { doc: () => PdfInfo }) {
  let list: ListRef | undefined;
  const tab = untracked(activeTab);
  let restoreOffset = tab.scrollOffset;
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
  const tops = computed(() => {
    let top = 0;
    return rows().map((row) => {
      const start = top;
      top += row.heightPt * row.scale + PAGE_FRAME + PAGE_GUTTER;
      return start;
    });
  });

  setPageNavigator((index) =>
    list?.scrollToOffset({ offset: tops()[index] ?? 0, animated: false }),
  );

  const pageAt = (offset: number, end: boolean) => {
    if (end) return rows().length - 1;
    const line = offset + 0.25 * Math.max(0, viewport().height - toolbarHeight());
    const starts = tops();
    let index = 0;
    while (index + 1 < starts.length && starts[index + 1] <= line) index += 1;
    return index;
  };

  return (
    <View
      testID="page-area"
      class="flex-1"
      style={{ backgroundColor: fills.pageArea }}
      onLayout={(event) => {
        viewport.set({ width: event.bounds.size.width, height: event.bounds.size.height });
        pageAreaWidth.set(event.bounds.size.width);
      }}
    >
      <If when={viewport().width > 0}>
        <List
          testID="pages"
          ref={(node) => (list = node)}
          class="flex-1"
          each={rows()}
          keyExtractor={(row) => row.key}
          estimatedItemSize={800}
          onLayout={() => {
            if (restoreOffset <= 0) return;
            list?.scrollToOffset({ offset: restoreOffset, animated: false });
            restoreOffset = 0;
          }}
          contentStyle={{
            paddingTop: toolbarHeight() + PAGE_GUTTER,
            paddingBottom: PAGE_GUTTER,
            paddingHorizontal: PAGE_GUTTER,
            gap: PAGE_GUTTER,
            alignItems: 'center',
          }}
          onScroll={(event) => {
            if (restoreOffset > 0) return;
            tools.reveal();
            tab.scrollOffset = event.offset.y;
            const end = event.offset.y + event.size.height >= event.contentSize.height - 1;
            showPage(pageAt(event.offset.y, end && event.offset.y > 0));
          }}
        >
          {(row) => <PageView page={row} />}
        </List>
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
        <View class="flex-row" style={{ paddingTop: tabBarVisible() ? TAB_BAR_HEIGHT : 0 }}>
          <If when={tabBarVisible()}>
            <View
              class="absolute left-0 right-0 top-0"
              style={{
                height: TAB_BAR_HEIGHT,
                borderRightWidth: 1,
                borderRightColor: SEPARATOR,
                backgroundColor: fills.sidebar,
              }}
            />
          </If>
          <Sidebar doc={props.doc} width={sidebarWidth} />
        </View>
      </If>
      <If when={viewMode() === 'gallery'} else={<PageArea doc={props.doc} />}>
        <GalleryView doc={props.doc} />
      </If>
    </View>
  );
}
