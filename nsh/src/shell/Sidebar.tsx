import {
  computed,
  createMotion,
  effect,
  Image,
  List,
  type ListRef,
  pixelRatio,
  resource,
  signal,
  Storage,
  Text,
  untracked,
  View,
} from 'nsh';
import { Pdf, type OutlineItem, type PdfInfo } from 'pdf-native';
import { contentsOutline, tocGeneration, useOutlineTopicSentences } from '../aids/contents';
import { renderRevision } from '../aids/watermark';
import { OutlineTopicRows, TocGenerationBanner } from '../aids/ContentsExtras';
import type { OutlineTopicSentence } from '../aids/outlineTopics';
import { AnnotationBrowser } from '../annotations/AnnotationBrowser';
import { annotations } from '../annotations/state';
import { strings as annotationStrings } from '../annotations/strings';
import { pageFilter, paperColor } from '../reader/PageView';
import { currentPage, goToPage, toolbarHeight } from '../session';
import {
  DOCUMENT_CURVE,
  DOCUMENT_OPEN_MS,
  MOTION_CURVE,
  MOTION_EASE,
  MOTION_MS,
  ms,
  SIDEBAR_MS,
  SIDEBAR_SHIFT,
  slow,
  takeSidebarEntrance,
} from './motion';
import { t } from './strings';
import { liquidGlass } from '../settings/preferences';
import { chrome, colors, fills, glass, solid } from './theme';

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
    () => ({
      id: props.row().id,
      index: props.row().index,
      pixels: pixels(),
      revision: renderRevision(),
    }),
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
        transitionProperty: 'colors',
        transitionDuration: ms(MOTION_MS),
        transitionTimingFunction: MOTION_EASE,
      }}
    >
      <View
        class="overflow-hidden"
        style={{
          width: props.row().width,
          height: props.row().height,
          borderRadius: 4,
          backgroundColor: paperColor(),
        }}
      >
        <If when={image()}>
          {(src) => (
            <Image
              src={src()}
              style={{ width: props.row().width, height: props.row().height, filter: pageFilter() }}
            />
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
function Thumbnails(props: { doc: () => PdfInfo; bottomInset: number }) {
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
        paddingBottom: props.bottomInset,
        gap: 14,
        alignItems: 'center',
      }}
    >
      {(row) => <Thumbnail row={row} />}
    </List>
  );
}

/** An outline entry: a chapter the reader has been in is greyed, as Electron's
 * `.sidebar-outline-read`. */
function OutlineRow(props: { item: () => OutlineItem; nested: boolean; read: boolean }) {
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
          color: props.read ? colors.secondary : colors.text,
        }}
      >
        {props.item().label}
      </Text>
      <Text style={{ fontSize: 11, color: colors.secondary }}>{String(props.item().page + 1)}</Text>
    </View>
  );
}

function Outline(props: {
  items: () => OutlineItem[];
  read: () => ReadonlySet<string>;
  topics: () => ReadonlyMap<number, OutlineTopicSentence[]>;
  bottomInset: number;
}) {
  const nested = () => props.items().some((item) => item.depth > 0);
  const rows = computed(() =>
    props.items().map((item, index) => ({ ...item, index, key: chapterKey(item, index) })),
  );
  return (
    <List
      testID="outline"
      class="flex-1"
      each={rows()}
      keyExtractor={(row) => row.key}
      estimatedItemSize={36}
      contentStyle={{ padding: 10, paddingBottom: props.bottomInset }}
    >
      {(row) => (
        <View>
          <OutlineRow item={row} nested={nested()} read={props.read().has(row().key)} />
          <OutlineTopicRows
            sentences={() => props.topics().get(row().index) ?? []}
            depth={() => row().depth}
          />
        </View>
      )}
    </List>
  );
}

/** An outline entry's identity within its document, as the read chapters are saved. */
function chapterKey(item: OutlineItem, index: number): string {
  return `${index}:${item.page}`;
}

/** The chapters the page lies in, as Electron's `chaptersAtPage`: a chapter runs until the next
 * heading at its depth or above, and a nested chapter's parents are visited with it, not its
 * skipped siblings. */
export function chaptersAtPage(outline: OutlineItem[], page: number): string[] {
  return outline
    .map((item, index) => ({ item, index }))
    .filter(({ item, index }) => {
      if (item.page > page) return false;
      const next = outline.slice(index + 1).find((later) => later.depth <= item.depth);
      return !next || page < next.page;
    })
    .map(({ item, index }) => chapterKey(item, index));
}

/** The chapters read in a document, kept under `read-chapters:<id>` as Electron keeps them, and
 * grown as the reader enters new ones. Derived from the saved list and the pages shown, so no
 * effect writes a signal. */
function readChapters(doc: () => PdfInfo, outline: () => OutlineItem[]) {
  const saved = resource(
    () => doc().id,
    async (id) => {
      const text = await Storage.getItem(`read-chapters:${id}`);
      let keys: string[] = [];
      try {
        const parsed = text ? (JSON.parse(text) as unknown) : [];
        if (Array.isArray(parsed))
          keys = (parsed as unknown[]).filter((key): key is string => typeof key === 'string');
      } catch {}
      return { id, keys };
    },
  );
  let seen = new Set<string>();
  let seenFor: string | null = null;
  const read = computed<ReadonlySet<string>>(() => {
    const id = doc().id;
    const base = saved();
    const items = outline();
    const page = currentPage();
    if (!base || base.id !== id) return new Set<string>();
    if (seenFor !== id) {
      seen = new Set(base.keys);
      seenFor = id;
    }
    if (items.length) for (const key of chaptersAtPage(items, page)) seen.add(key);
    return new Set(seen);
  });
  let stored = '';
  effect(() => {
    const keys = [...read()];
    const id = untracked(doc).id;
    const base = untracked(saved);
    if (!base || base.id !== id) return;
    const text = JSON.stringify(keys);
    if (keys.length <= base.keys.length || text === stored) return;
    stored = text;
    void Storage.setItem(`read-chapters:${id}`, text);
  });
  return read;
}

type SidebarTab = 'thumbnails' | 'outline' | 'annotations';

const SWITCH_HEIGHT = 28;
const SWITCH_MARGIN = 10;

/** 缩略图 / 目录 / 批注: Electron's Liquid Glass sidebar switch, a glass capsule floating over the
 * bottom of the rail with the list scrolling under it, its lens gliding between the segments over
 * 180 ms. Contents shows when the document has an outline, Annotations when it has annotations. */
function SegmentedSwitch(props: {
  tabs: () => SidebarTab[];
  tab: () => SidebarTab;
  onChange: (tab: SidebarTab) => void;
}) {
  const width = signal(0);
  const share = () => Math.max(0, (width() - 4) / Math.max(1, props.tabs().length));
  const offset = () => Math.max(0, props.tabs().indexOf(props.tab())) * share();
  const segment = (tab: SidebarTab) => (
    <View
      role="tab"
      testID={`sidebar-tab-${tab}`}
      accessibilityState={{ selected: props.tab() === tab }}
      onPress={() => props.onChange(tab)}
      class="flex-1 items-center justify-center"
      style={{ height: SWITCH_HEIGHT - 4 }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: props.tab() === tab ? '600' : '400',
          color: props.tab() === tab ? colors.text : colors.secondary,
        }}
      >
        {tab === 'annotations' ? annotationStrings().browser.title : t(tab)}
      </Text>
    </View>
  );
  return (
    <View
      testID="sidebar-switch"
      role="tablist"
      accessibilityLabel={t('sidebarView')}
      onLayout={(event) => width.set(event.bounds.size.width)}
      class="absolute flex-row"
      style={{
        left: SWITCH_MARGIN,
        right: SWITCH_MARGIN,
        bottom: SWITCH_MARGIN,
        height: SWITCH_HEIGHT,
        padding: 2,
        borderRadius: SWITCH_HEIGHT / 2,
        borderWidth: 1,
        ...(liquidGlass()
          ? {
              borderColor: glass.switchEdge,
              backgroundColor: glass.switchFill,
              boxShadow: glass.switchShadow,
              glassEffect: 'regular',
              backdropFilter: 'blur(18px) saturate(140%)',
            }
          : {
              borderColor: solid.border,
              backgroundColor: solid.palette,
              boxShadow: `inset 0 0 0 1px ${solid.border}, 0 1px 4px rgba(0,0,0,0.08)`,
            }),
      }}
    >
      <View
        testID="sidebar-switch-lens"
        class="absolute"
        style={{
          backgroundColor: liquidGlass() ? glass.switchThumb : solid.surface,
          top: 2,
          bottom: 2,
          left: 2,
          width: share(),
          borderRadius: (SWITCH_HEIGHT - 4) / 2,
          boxShadow: liquidGlass() ? glass.switchThumbShadow : `inset 0 0 0 1px ${solid.innerEdge}`,
          transform: [{ translateX: offset() }],
          transitionProperty: 'transform',
          transitionDuration: ms(180),
          transitionTimingFunction: 'ease-out',
        }}
      />
      <Each of={props.tabs()} key={(tab) => tab}>
        {(tab) => segment(tab())}
      </Each>
    </View>
  );
}

/** The sidebar's way in: from 12 points to the left over 200 ms when ⌘B shows it, from its whole
 * width over 360 ms with a document the tab opens (Electron's `animateDocumentSidebar`), at once
 * on a tab switch. Motions land at once when the user asks for less motion. */
function entranceMotion(width: number) {
  const entrance = takeSidebarEntrance();
  if (entrance === 'toggle')
    return createMotion({
      initial: { opacity: 0, translateX: -SIDEBAR_SHIFT },
      enter: {
        duration: slow(SIDEBAR_MS),
        keyframes: {
          opacity: [{ value: 0, easing: MOTION_CURVE }, 1],
          translateX: [{ value: -SIDEBAR_SHIFT, easing: MOTION_CURVE }, 0],
        },
      },
    });
  if (entrance === 'document')
    return createMotion({
      initial: { opacity: 0, translateX: -width },
      enter: {
        duration: slow(DOCUMENT_OPEN_MS),
        keyframes: {
          opacity: [{ value: 0, easing: DOCUMENT_CURVE }, 1],
          translateX: [{ value: -width, easing: DOCUMENT_CURVE }, 0],
        },
      },
    });
  return createMotion();
}

/** The thumbnails and outline rail. As in Electron's Liquid Glass look it has no fill of its own:
 * the window's sidebar material shows through it, and only its switch is glass. With
 * `liquidGlass()` off it takes Electron's solid sidebar fill (`#edeceb` / `#28282b`). */
export function Sidebar(props: { doc: () => PdfInfo; width: () => number }) {
  const tab = signal<SidebarTab>('thumbnails');
  const outline = resource(
    () => props.doc().id,
    (id) => Pdf.outline(id),
  );
  const items = () => contentsOutline(props.doc().id, outline() ?? []);
  const read = readChapters(props.doc, items);
  const annotated = () => {
    const shown = annotations();
    return shown.docId === props.doc().id && shown.items.length > 0;
  };
  const tabs = computed(() => {
    const shown: SidebarTab[] = ['thumbnails'];
    if (items().length) shown.push('outline');
    if (annotated()) shown.push('annotations');
    return shown;
  });
  const shownTab = () => (tabs().includes(tab()) ? tab() : 'thumbnails');
  const topics = useOutlineTopicSentences(props.doc, items, () => shownTab() === 'outline');
  let shownDone: string | null = null;
  effect(() => {
    const state = tocGeneration();
    if (state.status !== 'done' || state.docId !== props.doc().id) return;
    const marker = `${state.docId}:${state.count}`;
    if (shownDone === marker) return;
    shownDone = marker;
    tab.set('outline');
  });
  const bottomInset = () => (tabs().length > 1 ? SWITCH_HEIGHT + 2 * SWITCH_MARGIN + 8 : 20);
  const motion = entranceMotion(untracked(props.width));
  return (
    <View
      testID="sidebar"
      style={{
        width: props.width(),
        paddingTop: toolbarHeight(),
        backgroundColor: liquidGlass() ? 'transparent' : solid.sidebar,
        ...motion.style,
      }}
    >
      <TocGenerationBanner />
      <If when={shownTab() === 'thumbnails'}>
        <Thumbnails doc={props.doc} bottomInset={bottomInset()} />
      </If>
      <If when={shownTab() === 'outline'}>
        <Outline items={items} read={read} topics={topics} bottomInset={bottomInset()} />
      </If>
      <If when={shownTab() === 'annotations'}>
        <AnnotationBrowser doc={props.doc} outline={items} bottomInset={bottomInset()} />
      </If>
      <If when={tabs().length > 1}>
        <SegmentedSwitch tabs={tabs} tab={shownTab} onChange={(next) => tab.set(next)} />
      </If>
    </View>
  );
}
