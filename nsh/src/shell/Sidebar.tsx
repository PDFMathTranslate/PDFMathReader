import {
  cleanup,
  computed,
  createMotion,
  effect,
  Image,
  keymap,
  List,
  type ListRef,
  PanResponder,
  pixelRatio,
  resource,
  signal,
  Storage,
  Text,
  untracked,
  View,
  type ViewRef,
  windowSize,
} from 'nsh';
import { Pdf, type OutlineItem, type PdfInfo } from 'pdf-native';
import { foreground, pageImagesReleased } from '../activity/activity';
import { contentsOutline, tocGeneration, useOutlineTopicSentences } from '../aids/contents';
import { renderRevision } from '../aids/watermark';
import { OutlineTopicRows, TocGenerationBanner } from '../aids/ContentsExtras';
import type { OutlineTopicSentence } from '../aids/outlineTopics';
import { AnnotationBrowser } from '../annotations/AnnotationBrowser';
import { annotations } from '../annotations/state';
import { strings as annotationStrings } from '../annotations/strings';
import { viewMode } from '../reader/mode';
import { pageFilter, paperColor } from '../reader/PageView';
import { goToPageFromSidebar } from '../navigation/history';
import { currentPage, sidebarTab, toolbarHeight } from '../session';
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
import { Icon } from '../ui';
import outlineChevron from '../../assets/symbols/outline-chevron.svg';
import { createFocusGroup, holdArrowKeys } from './focus-group';
import { liquidGlass } from '../settings/preferences';
import { chrome, colors, fills, glass, solid } from './theme';
import { TitlebarWash } from './TitlebarWash';

/** The box a thumbnail fits at the sidebar's default width (Electron's `thumbnailScale`). */
const THUMB_BOX = { width: 128, height: 160 };
const RENDER_STEP = 128;

/** Electron's macOS sidebar, `.desktop .sidebar { flex-basis: 210px }`, which overrides the
 * 238-point `--sidebar-width` column there, and 190 in a window 900 points wide or less. */
const SIDEBAR_WIDTH = 210;
const NARROW_SIDEBAR_WIDTH = 190;
const NARROW_WINDOW = 900;
/** Electron's `setSidebarWidth`: a dragged sidebar stays 200 to 640 points wide and at most half
 * the window; the arrow keys move its edge 20 points. */
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 640;
const SIDEBAR_KEY_STEP = 20;
/** The width of the drag band on the sidebar's right edge (`.sidebar-resize-handle`). */
const RESIZE_HANDLE_WIDTH = 6;

/** The width the user gave the sidebar and the default width it had then, which thumbnails scale
 * against (Electron's `sidebarWidth` and `sidebarDefaultWidth`); `null` until it is resized. */
const resizedSidebar = signal<{ width: number; base: number } | null>(null);

/** The sidebar's width in a window `windowWidth` points wide: the width the user gave it, else
 * Electron's default for that width. */
export function sidebarWidthIn(windowWidth: number): number {
  const resized = resizedSidebar();
  if (resized) return resized.width;
  return windowWidth > 0 && windowWidth <= NARROW_WINDOW ? NARROW_SIDEBAR_WIDTH : SIDEBAR_WIDTH;
}

/** Gives the sidebar `width`, inside Electron's limits for the window's width now. */
function resizeSidebar(width: number, current: number): void {
  const limit = Math.min(MAX_SIDEBAR_WIDTH, untracked(windowSize).width * 0.5);
  resizedSidebar.update((resized) => ({
    width: Math.round(Math.max(MIN_SIDEBAR_WIDTH, Math.min(limit, width))),
    base: resized?.base ?? current,
  }));
}

/** How much larger thumbnails are than at the default width (Electron's `thumbnailFactor`). */
const thumbnailFactor = () => {
  const resized = resizedSidebar();
  return resized ? resized.width / resized.base : 1;
};

/** The band on the sidebar's right edge, below the toolbar, that resizes it: dragged, or with the
 * arrow keys, Home and End once a click focused it (bound over the reader's own arrows while it has
 * the focus), as Electron's `.sidebar-resize-handle`, tinted
 * with the accent while hovered or focused. */
function ResizeHandle(props: { width: () => number }) {
  const hovered = signal(false);
  const focused = signal(false);
  let handle: ViewRef | undefined;
  let unbindKeys: (() => void) | undefined;
  cleanup(() => unbindKeys?.());
  const step = (delta: number) => {
    const width = untracked(props.width);
    resizeSidebar(width + delta, width);
  };
  let start = 0;
  const handlers = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      start = untracked(props.width);
    },
    onPanResponderMove: (_, gesture) => resizeSidebar(start + gesture.dx, start),
    onPanResponderRelease: (_, gesture) => {
      if (Math.abs(gesture.dx) < 3 && Math.abs(gesture.dy) < 3) handle?.focus();
    },
  }).panHandlers;
  return (
    <View
      testID="sidebar-resize-handle"
      role="adjustable"
      focusable
      accessibilityLabel={t('resizeSidebar')}
      accessibilityValue={{
        min: MIN_SIDEBAR_WIDTH,
        max: MAX_SIDEBAR_WIDTH,
        now: Math.round(props.width()),
      }}
      ref={(node: ViewRef) => (handle = node)}
      {...handlers}
      onFocus={() => {
        focused.set(true);
        const release = holdArrowKeys();
        const unbind = keymap.bind(
          {
            left: () => step(-SIDEBAR_KEY_STEP),
            right: () => step(SIDEBAR_KEY_STEP),
            home: () => resizeSidebar(MIN_SIDEBAR_WIDTH, untracked(props.width)),
            end: () => resizeSidebar(MAX_SIDEBAR_WIDTH, untracked(props.width)),
          },
          { when: 'always' },
        );
        unbindKeys = () => {
          unbind();
          release();
        };
      }}
      onBlur={() => {
        focused.set(false);
        unbindKeys?.();
        unbindKeys = undefined;
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      class="absolute right-0 bottom-0"
      style={{
        top: toolbarHeight(),
        width: RESIZE_HANDLE_WIDTH,
        zIndex: 5,
        cursor: 'col-resize',
        backgroundColor: hovered() || focused() ? `${colors.accent}59` : 'transparent',
      }}
    />
  );
}

interface ThumbRow {
  /** The page's number, as Electron keys its thumbnails (`:key="item.number"`): a page edit,
   * which makes a new document, redraws the thumbnails in place instead of building them anew,
   * so a press or a double press that spans the edit stays on one view. */
  key: string;
  id: string;
  index: number;
  width: number;
  height: number;
}

/** ↑ and ↓ between the focused thumbnail and its neighbours. */
const thumbnailArrows = createFocusGroup();
/** ↑ and ↓ between the focused outline entry and its neighbours. */
const outlineArrows = createFocusGroup();

/** A page's thumbnail: a press goes to the page and a double press opens the gallery, as Electron's
 * `@dblclick`. Only even click counts are double presses: the count goes on over presses that
 * follow, so an odd one starts the next pair, and its second press would land in the gallery. */
function Thumbnail(props: { row: () => ThumbRow; count: () => number }) {
  const selected = () => currentPage() === props.row().index;
  let node: ViewRef | undefined;
  cleanup(() => thumbnailArrows.release(untracked(props.row).index, node));
  const pixels = () => Math.ceil((props.row().width * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  /** What to render; outside the foreground with Reduce resource usage on, nothing new: the
   * request stays as it was, or none for a thumbnail not drawn yet (Electron's `renderThumbnails`
   * returns while `activity.foreground` is false). */
  let request: { id: string; index: number; pixels: number; revision: number } | undefined;
  const image = resource(
    () => {
      if (!foreground()) return request;
      request = {
        id: props.row().id,
        index: props.row().index,
        pixels: pixels(),
        revision: renderRevision(),
      };
      return request;
    },
    (request) => Pdf.renderThumbnail(request.id, request.index, request.pixels),
  );
  /** The thumbnail's image, none once the page images are released (Electron's `resetBitmaps`
   * clears the thumbnail canvases too): the paper shows alone until the reader comes back. */
  const shown = () => (pageImagesReleased() ? undefined : image());
  return (
    <View
      role="button"
      testID={`thumbnail-${props.row().index + 1}`}
      focusable
      ref={(view: ViewRef) => {
        node = view;
        thumbnailArrows.register(untracked(props.row).index, view);
      }}
      {...thumbnailArrows.focusHandlers(() => props.row().index, props.count, goToPageFromSidebar)}
      accessibilityLabel={t('goToPage', { page: props.row().index + 1 })}
      accessibilityState={{ selected: selected() }}
      onPress={(event) => {
        node?.focus();
        if (event.clickCount % 2 === 0) viewMode.set('gallery');
        else goToPageFromSidebar(props.row().index);
      }}
      class="items-center"
      style={{
        width: props.row().width + 16,
        padding: 8,
        gap: 10,
        borderRadius: 7,
        borderCurve: 'continuous',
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
          borderCurve: 'continuous',
          backgroundColor: paperColor(),
        }}
      >
        <If when={shown()}>
          {(src) => (
            <Image
              testID={`thumbnail-image-${props.row().index + 1}`}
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
 * takes, as Electron's `scrollThumbnailTo` does; the first page scrolls to the list's top, so its
 * 24-point inset under the toolbar (`.sidebar .thumbnail-list { padding: 24px 12px 22px }`)
 * shows. */
function Thumbnails(props: { doc: () => PdfInfo; bottomInset: number }) {
  let list: ListRef | undefined;
  const whole = new Set<number>();
  effect(() => {
    const page = currentPage();
    if (whole.has(page)) return;
    const above = whole.size > 0 && page < Math.min(...whole);
    queueMicrotask(() =>
      page === 0
        ? list?.scrollToOffset({ offset: 0, animated: false })
        : list?.scrollToIndex({
            index: page,
            viewPosition: above || !whole.size ? 0 : 1,
            animated: false,
          }),
    );
  });
  const rows = computed<ThumbRow[]>(() =>
    props.doc().pages.map((size, index) => {
      const factor = thumbnailFactor();
      const scale = Math.min(
        (THUMB_BOX.width * factor) / size.width,
        (THUMB_BOX.height * factor) / size.height,
      );
      return {
        key: String(index),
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
        paddingHorizontal: 13,
        paddingBottom: props.bottomInset,
        gap: 14,
        alignItems: 'center',
      }}
    >
      {(row) => <Thumbnail row={row} count={() => rows().length} />}
    </List>
  );
}

/** An outline entry, as Electron's `.sidebar-outline-row`: a 20-point slot with the arrow that
 * folds an entry with others under it (a double click folds it too), its title, and its page
 * number on the first line. A chapter the reader has been in is greyed
 * (`.sidebar-outline-read`). */
function OutlineRow(props: {
  item: () => OutlineItem;
  nested: boolean;
  read: boolean;
  index: () => number;
  count: () => number;
  pageAt: (index: number) => number;
  expandable: boolean;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const strong = () => props.nested && props.item().depth === 0;
  let node: ViewRef | undefined;
  cleanup(() => outlineArrows.release(untracked(props.index), node));
  return (
    <View
      class="flex-row items-start rounded-[14px] corner-squircle"
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{ paddingLeft: 6 + Math.min(props.item().depth, 8) * 12 }}
    >
      <If when={props.expandable} else={<View style={{ width: 20 }} />}>
        <View
          role="button"
          testID={`outline-toggle-${props.index()}`}
          accessibilityLabel={t(props.collapsed ? 'expandChapter' : 'collapseChapter', {
            title: props.item().label,
          })}
          accessibilityState={{ expanded: !props.collapsed }}
          onPress={props.onToggle}
          class="items-center justify-center"
          style={{ width: 20, height: 18, marginTop: 9 }}
        >
          <View
            style={{
              transform: [{ rotate: props.collapsed ? '0deg' : '90deg' }],
              transitionProperty: 'transform',
              transitionDuration: ms(180),
            }}
          >
            <Icon src={outlineChevron} size={12} color={colors.text} />
          </View>
        </View>
      </If>
      <View
        role="button"
        focusable
        ref={(view: ViewRef) => {
          node = view;
          outlineArrows.register(untracked(props.index), view);
        }}
        {...outlineArrows.focusHandlers(props.index, props.count, (target) =>
          goToPageFromSidebar(props.pageAt(target)),
        )}
        accessibilityLabel={props.item().label}
        onPress={(event) => {
          node?.focus();
          if (event.clickCount % 2 === 0) {
            if (props.expandable) props.onToggle();
          } else goToPageFromSidebar(props.item().page);
        }}
        class="flex-1 flex-row items-start rounded-[14px] corner-squircle"
        style={{ paddingVertical: 9, paddingLeft: 2, paddingRight: 8, gap: 8 }}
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
        <Text style={{ fontSize: 11, lineHeight: 15.4, color: colors.secondary }}>
          {String(props.item().page + 1)}
        </Text>
      </View>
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
  const folded = signal<ReadonlySet<string>>(new Set());
  const rows = computed(() => {
    const items = props.items();
    const shut = folded();
    let under = Infinity;
    return items
      .map((item, index) => ({
        ...item,
        index,
        key: chapterKey(item, index),
        expandable:
          (items[index + 1]?.depth ?? -1) > item.depth ||
          (props.topics().get(index)?.length ?? 0) > 0,
      }))
      .filter((row) => {
        if (row.depth > under) return false;
        under = shut.has(row.key) ? row.depth : Infinity;
        return true;
      })
      .map((row, position) => ({ ...row, position }));
  });
  const toggle = (key: string) =>
    folded.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(key)) next.add(key);
      return next;
    });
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
          <OutlineRow
            item={row}
            nested={nested()}
            read={props.read().has(row().key)}
            index={() => row().position}
            count={() => rows().length}
            pageAt={(index) => rows()[index].page}
            expandable={row().expandable}
            collapsed={folded().has(row().key)}
            onToggle={() => toggle(row().key)}
          />
          <If when={!folded().has(row().key)}>
            <OutlineTopicRows
              sentences={() => props.topics().get(row().index) ?? []}
              depth={() => row().depth}
            />
          </If>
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

const SWITCH_HEIGHT = 30;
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
          color: colors.text,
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
        borderCurve: 'continuous',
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
          borderCurve: 'continuous',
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
 * `liquidGlass()` off it tints that material with Electron's sidebar fill, opaque under Reduce
 * transparency (`#edeceb` / `#28282b`). */
export function Sidebar(props: { doc: () => PdfInfo; width: () => number }) {
  const tab = sidebarTab;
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
  /** The lists end 8 points over the switch, as Electron's, rather than under it. */
  const switchRoom = () => (tabs().length > 1 ? SWITCH_HEIGHT + SWITCH_MARGIN + 8 : 0);
  const bottomInset = () => 22;
  const motion = entranceMotion(untracked(props.width));
  return (
    <View
      testID="sidebar"
      style={{
        width: props.width(),
        paddingTop: toolbarHeight(),
        paddingBottom: switchRoom(),
        backgroundColor: liquidGlass() ? 'transparent' : fills.sidebar,
        ...motion.style,
      }}
    >
      <TitlebarWash surface="sidebar" />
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
      <If when={!liquidGlass()}>
        <SidebarEdge />
      </If>
      <ResizeHandle width={props.width} />
    </View>
  );
}

/** Electron's `.sidebar` edge with Liquid Glass off, below the titlebar: its `--chrome-divider`
 * border on the last point of the sidebar and the 46 % white `box-shadow` on the point after it,
 * over the reader. */
function SidebarEdge() {
  return (
    <>
      <View
        class="absolute right-0 bottom-0"
        style={{
          top: toolbarHeight(),
          width: 1,
          pointerEvents: 'none',
          backgroundColor: chrome.divider,
        }}
      />
      <View
        class="absolute bottom-0"
        style={{
          top: toolbarHeight(),
          right: -1,
          width: 1,
          pointerEvents: 'none',
          backgroundColor: 'rgba(255,255,255,0.46)',
        }}
      />
    </>
  );
}
