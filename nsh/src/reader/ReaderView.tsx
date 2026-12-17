import { computed, List, type ListRef, signal, View } from 'nsh';
import type { PdfInfo } from 'pdf-native';
import { GalleryView } from '../gallery/GalleryView';
import { SearchBar } from '../search/SearchBar';
import { pageAreaWidth, pageScale, setPageNavigator, showPage, sidebarVisible } from '../session';
import { Sidebar } from '../shell/Sidebar';
import { fills, PAGE_GUTTER, TOOLBAR_HEIGHT } from '../shell/theme';
import { createToolsVisibility, FloatingTools } from './FloatingTools';
import { viewMode } from './mode';
import { PageView } from './PageView';
import type { PageGeometry } from './types';

const PAGE_FRAME = 2;
const CONTENT_TOP = TOOLBAR_HEIGHT + PAGE_GUTTER;

interface PageRow extends PageGeometry {
  key: string;
}

function PageArea(props: { doc: () => PdfInfo }) {
  let list: ListRef | undefined;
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
    const line = offset + 0.25 * Math.max(0, viewport().height - TOOLBAR_HEIGHT);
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
          contentStyle={{
            paddingTop: CONTENT_TOP,
            paddingBottom: PAGE_GUTTER,
            paddingHorizontal: PAGE_GUTTER,
            gap: PAGE_GUTTER,
            alignItems: 'center',
          }}
          onScroll={(event) => {
            tools.reveal();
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
  return (
    <View class="flex-1 flex-row" onLayout={(event) => width.set(event.bounds.size.width)}>
      <If when={sidebarVisible()}>
        <Sidebar doc={props.doc} width={() => (width() > 0 && width() < 900 ? 190 : 210)} />
      </If>
      <If when={viewMode() === 'gallery'} else={<PageArea doc={props.doc} />}>
        <GalleryView doc={props.doc} />
      </If>
    </View>
  );
}
