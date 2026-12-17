import {
  computed,
  effect,
  Image,
  List,
  type ListRef,
  pixelRatio,
  resource,
  signal,
  Text,
  View,
} from 'nsh';
import { Pdf, type OutlineItem, type PdfInfo } from 'pdf-native';
import { currentPage, goToPage, toolbarHeight } from '../session';
import { t } from './strings';
import { chrome, colors, fills } from './theme';

const THUMB_BOX = { width: 128, height: 160 };
const RENDER_STEP = 128;

interface ThumbRow {
  key: string;
  id: string;
  index: number;
  width: number;
  height: number;
}

function Thumbnail(props: { row: () => ThumbRow }) {
  const selected = () => currentPage() === props.row().index;
  const pixels = () => Math.ceil((props.row().width * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const image = resource(
    () => ({ id: props.row().id, index: props.row().index, pixels: pixels() }),
    (request) => Pdf.renderPage(request.id, request.index, request.pixels),
  );
  return (
    <View
      role="button"
      testID={`thumbnail-${props.row().index + 1}`}
      accessibilityLabel={t('goToPage', { page: props.row().index + 1 })}
      accessibilityState={{ selected: selected() }}
      onPress={() => goToPage(props.row().index)}
      class="items-center"
      style={{
        width: props.row().width + 16,
        padding: 8,
        gap: 6,
        borderRadius: 7,
        backgroundColor: selected() ? fills.selectedThumbnail : 'transparent',
      }}
    >
      <View
        class="overflow-hidden bg-white"
        style={{ width: props.row().width, height: props.row().height, borderRadius: 4 }}
      >
        <If when={image()}>
          {(src) => (
            <Image src={src()} style={{ width: props.row().width, height: props.row().height }} />
          )}
        </If>
      </View>
      <Text
        style={{
          fontSize: 11,
          fontWeight: '500',
          color: selected() ? colors.thumbnailLabel : colors.secondary,
        }}
      >
        {String(props.row().index + 1)}
      </Text>
    </View>
  );
}

/** Keeps the current page's thumbnail in view as the reader moves, scrolling as little as it
 * takes, as Electron's `scrollThumbnailTo` does. */
function Thumbnails(props: { doc: () => PdfInfo }) {
  let list: ListRef | undefined;
  const whole = new Set<number>();
  effect(() => {
    const page = currentPage();
    if (whole.has(page)) return;
    const above = whole.size > 0 && page < Math.min(...whole);
    queueMicrotask(() =>
      list?.scrollToIndex({
        index: page,
        viewPosition: above || !whole.size ? 0 : 1,
        animated: false,
      }),
    );
  });
  const rows = computed<ThumbRow[]>(() =>
    props.doc().pages.map((size, index) => {
      const scale = Math.min(THUMB_BOX.width / size.width, THUMB_BOX.height / size.height);
      return {
        key: `${props.doc().id}:${index}`,
        id: props.doc().id,
        index,
        width: Math.round(size.width * scale),
        height: Math.round(size.height * scale),
      };
    }),
  );
  return (
    <List
      testID="thumbnails"
      ref={(node) => (list = node)}
      class="flex-1"
      viewabilityConfig={{ itemVisibleThreshold: 1 }}
      onViewableItemsChange={({ changed }) => {
        for (const token of changed)
          if (token.isViewable) whole.add(token.index);
          else whole.delete(token.index);
      }}
      each={rows()}
      keyExtractor={(row) => row.key}
      estimatedItemSize={THUMB_BOX.height + 50}
      contentStyle={{
        paddingTop: 24,
        paddingHorizontal: 14,
        paddingBottom: 20,
        gap: 14,
        alignItems: 'center',
      }}
    >
      {(row) => <Thumbnail row={row} />}
    </List>
  );
}

function OutlineRow(props: { item: () => OutlineItem; nested: boolean }) {
  const strong = () => props.nested && props.item().depth === 0;
  return (
    <View
      role="button"
      accessibilityLabel={props.item().label}
      onPress={() => goToPage(props.item().page)}
      class="flex-row items-center rounded-[14px]"
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{
        minHeight: 36,
        paddingVertical: 6,
        paddingLeft: 6 + Math.min(props.item().depth, 8) * 12,
        paddingRight: 8,
        gap: 8,
      }}
    >
      <Text
        class="flex-1"
        style={{
          fontSize: 13,
          lineHeight: 18.2,
          fontWeight: strong() ? '700' : '400',
          color: colors.text,
        }}
      >
        {props.item().label}
      </Text>
      <Text style={{ fontSize: 11, color: colors.secondary }}>{String(props.item().page + 1)}</Text>
    </View>
  );
}

function Outline(props: { items: () => OutlineItem[] }) {
  const nested = () => props.items().some((item) => item.depth > 0);
  const rows = computed(() =>
    props.items().map((item, index) => ({ ...item, key: `${index}:${item.page}` })),
  );
  return (
    <List
      testID="outline"
      class="flex-1"
      each={rows()}
      keyExtractor={(row) => row.key}
      estimatedItemSize={36}
      contentStyle={{ padding: 10 }}
    >
      {(row) => <OutlineRow item={row} nested={nested()} />}
    </List>
  );
}

type SidebarTab = 'thumbnails' | 'outline';

function SegmentedSwitch(props: { tab: () => SidebarTab; onChange: (tab: SidebarTab) => void }) {
  const width = signal(0);
  const half = () => Math.max(0, (width() - 4) / 2);
  const segment = (tab: SidebarTab) => (
    <View
      role="tab"
      accessibilityState={{ selected: props.tab() === tab }}
      onPress={() => props.onChange(tab)}
      class="flex-1 items-center justify-center"
      style={{ height: 24 }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: props.tab() === tab ? '600' : '400',
          color: props.tab() === tab ? colors.text : colors.secondary,
        }}
      >
        {t(tab)}
      </Text>
    </View>
  );
  return (
    <View
      role="tablist"
      accessibilityLabel={t('sidebarView')}
      onLayout={(event) => width.set(event.bounds.size.width)}
      class="flex-row"
      style={{
        marginTop: 8,
        marginHorizontal: 10,
        marginBottom: 10,
        padding: 2,
        borderRadius: 14,
        backgroundColor: chrome.switchTrack,
        boxShadow: `inset 0 0 0 1px ${chrome.switchEdge}`,
      }}
    >
      <View
        class="absolute"
        style={{
          backgroundColor: chrome.switchThumb,
          top: 2,
          bottom: 2,
          left: 2,
          width: half(),
          borderRadius: 12,
          boxShadow: '0 1px 3px #00000014',
          transform: [{ translateX: props.tab() === 'outline' ? half() : 0 }],
          transitionProperty: 'transform',
          transitionDuration: 180,
          transitionTimingFunction: 'ease-out',
        }}
      />
      {segment('thumbnails')}
      {segment('outline')}
    </View>
  );
}

export function Sidebar(props: { doc: () => PdfInfo; width: () => number }) {
  const tab = signal<SidebarTab>('thumbnails');
  const outline = resource(
    () => props.doc().id,
    (id) => Pdf.outline(id),
  );
  const items = () => outline() ?? [];
  const shownTab = () => (items().length ? tab() : 'thumbnails');
  return (
    <View
      testID="sidebar"
      style={{
        width: props.width(),
        paddingTop: toolbarHeight(),
        borderRightWidth: 1,
        borderRightColor: chrome.divider,
        backgroundColor: fills.sidebar,
      }}
    >
      <If when={shownTab() === 'outline'} else={<Thumbnails doc={props.doc} />}>
        <Outline items={items} />
      </If>
      <If when={items().length > 0}>
        <SegmentedSwitch tab={shownTab} onChange={(next) => tab.set(next)} />
      </If>
    </View>
  );
}
