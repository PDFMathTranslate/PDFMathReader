import {
  cleanup,
  Clipboard,
  computed,
  Image,
  List,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
} from 'nsh';
import { createFocusGroup } from '../shell/focus-group';
import { DatePicker, Input } from 'nsh/base';
import { Menu } from 'nsh/desktop';
import type { OutlineItem, PdfInfo } from 'pdf-native';
import { goToPage, notice } from '../session';
import { chrome, colors, fills } from '../shell/theme';
import { symbols } from '../shell/symbols';
import { popupGlassMenu } from '../ui-glass';
import {
  annotationSections,
  type BrowserFilter,
  type BrowserGroup,
  EMPTY_FILTER,
  filterCount,
  oneLine,
} from './browser';
import { type Annotation, annotations, HIGHLIGHT_COLORS, removeAnnotation } from './state';
import { strings } from './strings';

/** The browser's search and filters, kept while the app runs so switching sidebar tabs keeps
 * them, as Electron's sidebar does. */
const filter = signal<BrowserFilter>(EMPTY_FILTER);

/** A highlight color's name (Yellow, Green…), or the value itself for a custom one. */
export function colorName(color: string): string {
  const index = HIGHLIGHT_COLORS.findIndex((value) => value.toLowerCase() === color.toLowerCase());
  if (index >= 0) return strings().colors[index];
  return color || strings().browser.unknownColor;
}

function sectionTitle(key: string, label: string): string {
  const words = strings().browser;
  const [group, value] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
  if (group === 'kind') return value === 'highlight' ? words.highlight : words.commentKind;
  if (group === 'date')
    return (
      { today: words.today, week: words.week, month: words.month, older: words.older }[value] ??
      words.unknownDate
    );
  if (group === 'color') return value === 'unknown' ? words.unknownColor : colorName(value);
  if (group === 'chapter') return value === 'unknown' ? words.noChapter : label;
  return '';
}

function formatDate(item: Annotation): string {
  const date = new Date(item.modifiedAt || item.createdAt);
  return Number.isNaN(date.getTime())
    ? strings().browser.unknownDate
    : date.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** Electron's filter popover as a native menu: Type, Color and Chapter, each a radio list with
 * All, and Reset Filters. */
function openFilterMenu(outline: readonly OutlineItem[], at: { x: number; y: number }) {
  const words = strings().browser;
  const current = filter();
  const set = (change: Partial<BrowserFilter>) =>
    filter.update((value) => ({ ...value, ...change }));
  const used = [...new Set(annotations().items.map((item) => item.color.toLowerCase()))].sort();
  void Menu.popup(
    [
      {
        label: words.kind,
        submenu: [
          { label: words.all, checked: !current.kind, onSelect: () => set({ kind: '' }) },
          {
            label: words.highlight,
            checked: current.kind === 'highlight',
            onSelect: () => set({ kind: 'highlight' }),
          },
          {
            label: words.commentKind,
            checked: current.kind === 'comment',
            onSelect: () => set({ kind: 'comment' }),
          },
        ],
      },
      {
        label: words.color,
        submenu: [
          { label: words.all, checked: !current.color, onSelect: () => set({ color: '' }) },
          ...used.map((color) => ({
            label: colorName(color),
            checked: current.color === color,
            onSelect: () => set({ color }),
          })),
        ],
      },
      outline.length > 0 && {
        label: words.chapter,
        submenu: [
          { label: words.all, checked: !current.chapter, onSelect: () => set({ chapter: '' }) },
          ...outline.map((entry, index) => ({
            label: `${'  '.repeat(Math.min(entry.depth, 6))}${oneLine(entry.label)}`,
            checked: current.chapter === String(index),
            onSelect: () => set({ chapter: String(index) }),
          })),
          {
            label: words.noChapter,
            checked: current.chapter === 'unknown',
            onSelect: () => set({ chapter: 'unknown' }),
          },
        ],
      },
      { type: 'separator' },
      {
        label: words.reset,
        disabled: filterCount(current) === 0,
        onSelect: () => set({ kind: '', color: '', chapter: '', from: '', to: '' }),
      },
    ],
    at,
  );
}

function openGroupMenu(hasOutline: boolean, at: { x: number; y: number }) {
  const words = strings().browser;
  const groups: [BrowserGroup, string][] = [
    ['none', words.none],
    ['kind', words.kind],
    ['date', words.date],
    ['color', words.color],
    ...(hasOutline ? ([['chapter', words.chapter]] as [BrowserGroup, string][]) : []),
  ];
  void Menu.popup(
    groups.map(([group, label]) => ({
      label,
      checked: filter().group === group,
      onSelect: () => filter.update((value) => ({ ...value, group })),
    })),
    at,
  );
}

function ToolButton(props: {
  testID: string;
  label: string;
  active: boolean;
  onPress: (at: { x: number; y: number }) => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={(event) => props.onPress(event.pagePosition)}
      class="items-center justify-center rounded-[7px] px-2"
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{
        height: 24,
        backgroundColor: props.active ? fills.selectedThumbnail : 'transparent',
      }}
    >
      <Text style={{ fontSize: 11, color: props.active ? colors.text : colors.secondary }}>
        {props.label}
      </Text>
    </View>
  );
}

type Row =
  | { type: 'header'; key: string; title: string; count: number; swatch?: string }
  | { type: 'item'; key: string; item: Annotation };

/** Electron's From and To as one range picker beside Filter and Group: the annotations made in
 * the days picked; the clear button lifts the bound. */
function DateRangeButton() {
  const words = () => strings().browser;
  const value = (): [string, string] | null =>
    filter().from || filter().to ? [filter().from, filter().to] : null;
  return (
    <DatePicker
      range
      cleanable
      value={value() as never}
      onChange={({ value: picked }) => {
        const [from, to] = Array.isArray(picked) ? picked : ['', ''];
        filter.update((current) => ({ ...current, from: from ?? '', to: to ?? '' }));
      }}
      accessibilityLabel={`${words().from} – ${words().to}`}
      clearButton={<Text style={{ fontSize: 11, color: colors.secondary }}>×</Text>}
      clearButtonAccessibilityLabel={words().reset}
      offset={4}
      popupStyle={{
        padding: 10,
        borderRadius: 12,
        backgroundColor: chrome.raised,
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
      }}
      itemClass="h-7 min-w-7 items-center justify-center rounded-md selected:bg-accent"
      headerClass="flex-row items-center justify-between"
      rowClass="flex-row justify-between"
      class="flex-row items-center"
      trigger={
        <View
          testID="annotation-browser-dates"
          class="items-center justify-center rounded-[7px] px-2"
          hoverStyle={{ backgroundColor: chrome.pressed }}
          style={{
            height: 24,
            backgroundColor: value() ? fills.selectedThumbnail : 'transparent',
          }}
        >
          <Text style={{ fontSize: 11, color: value() ? colors.text : colors.secondary }}>
            {value()
              ? `${filter().from || '…'} – ${filter().to || '…'}`
              : `${words().from} – ${words().to}`}
          </Text>
        </View>
      }
    />
  );
}

/** ↑ and ↓ between the focused annotation and its neighbours, as Electron's `sidebarKeyboard`. */
const itemArrows = createFocusGroup();

/** Goes to where annotation `item` is. */
const openItem = (item: Annotation) => goToPage(item.page, item.rects[0]?.y);

function ItemRow(props: {
  item: Annotation;
  index: () => number;
  count: () => number;
  itemAt: (index: number) => Annotation;
}) {
  const words = strings();
  const text = () => oneLine(props.item.text);
  const comment = () => oneLine(props.item.comment);
  let node: ViewRef | undefined;
  cleanup(() => itemArrows.release(untracked(props.index), node));
  const open = () => {
    node?.focus();
    openItem(props.item);
  };
  const menu = (at: { x: number; y: number }) =>
    popupGlassMenu(
      [
        {
          label: words.copy,
          testID: 'annotation-browser-copy',
          onSelect: () => {
            const value = [props.item.text, props.item.comment].filter(Boolean).join('\n\n');
            void Clipboard.writeText(value).then(() => notice.set(words.browser.copied));
          },
        },
        {
          label: words.deleteItem,
          testID: 'annotation-browser-delete',
          onSelect: () => removeAnnotation(props.item.id),
        },
      ],
      at,
    );
  return (
    <View
      role="button"
      testID={`annotation-browser-item-${props.item.id}`}
      focusable
      ref={(view: ViewRef) => {
        node = view;
        itemArrows.register(untracked(props.index), view);
      }}
      {...itemArrows.focusHandlers(props.index, props.count, (target) =>
        openItem(props.itemAt(target)),
      )}
      accessibilityLabel={`${text() || comment()} · ${words.browser.page.replace('{page}', String(props.item.page + 1))}`}
      onPress={open}
      onContextMenu={(event) => menu(event.pagePosition)}
      class="flex-row rounded-[12px]"
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{ gap: 8, paddingVertical: 7, paddingHorizontal: 8 }}
    >
      <View
        style={{
          width: 4,
          borderRadius: 2,
          alignSelf: 'stretch',
          backgroundColor: props.item.color || colors.tertiary,
          opacity: props.item.kind === 'comment' && !props.item.color ? 0.5 : 0.85,
        }}
      />
      <View class="flex-1" style={{ gap: 3 }}>
        <If when={text()}>
          <Text style={{ numberOfLines: 3, fontSize: 12, lineHeight: 17, color: colors.text }}>
            {text()}
          </Text>
        </If>
        <If when={comment()}>
          <Text
            style={{
              numberOfLines: 3,
              fontSize: 12,
              lineHeight: 17,
              color: colors.secondary,
              fontStyle: 'italic',
            }}
          >
            {comment()}
          </Text>
        </If>
        <Text
          testID={`annotation-browser-meta-${props.item.id}`}
          style={{ fontSize: 10, color: colors.tertiary }}
        >
          {[
            props.item.origin === 'translation' ? words.browser.translation : words.browser.source,
            words.browser.pageMeta.replace('{page}', String(props.item.page + 1)),
            formatDate(props.item),
          ].join(' · ')}
        </Text>
      </View>
    </View>
  );
}

/** The sidebar's Annotations view, Electron's annotation browser: every highlight and comment of
 * the document in reading order, searchable in their text and comments, filtered by type, color
 * and chapter, grouped by type, date, color or chapter. A press goes to the annotation; a
 * secondary press offers Copy and Delete. */
export function AnnotationBrowser(props: {
  doc: () => PdfInfo;
  outline: () => OutlineItem[];
  bottomInset: number;
}) {
  const items = () => {
    const shown = annotations();
    return shown.docId === props.doc().id ? shown.items : [];
  };
  const rows = computed<Row[]>(() =>
    annotationSections(items(), props.outline(), filter()).flatMap((section) => {
      const title = sectionTitle(section.key, section.label);
      const swatch =
        section.key.startsWith('color:') && section.key !== 'color:unknown'
          ? section.label
          : undefined;
      return [
        ...(title
          ? [
              {
                type: 'header' as const,
                key: `h:${section.key}`,
                title,
                count: section.items.length,
                swatch,
              },
            ]
          : []),
        ...section.items.map((item) => ({ type: 'item' as const, key: item.id, item })),
      ];
    }),
  );
  /** The annotations as the list shows them, headers left out. */
  const itemRows = computed(() => rows().flatMap((row) => (row.type === 'item' ? [row.item] : [])));
  const filtered = () => filterCount(filter()) > 0;
  const words = () => strings().browser;
  return (
    <View testID="annotation-browser" class="flex-1">
      <View style={{ paddingHorizontal: 10, paddingTop: 10, paddingBottom: 4, gap: 7 }}>
        <View
          class="flex-row items-center"
          style={{
            height: 28,
            paddingHorizontal: 7,
            gap: 6,
            borderRadius: 14,
            backgroundColor: chrome.pressed,
          }}
        >
          <Image
            src={symbols.magnifyingglass}
            style={{ width: 14, height: 14, tintColor: colors.secondary }}
          />
          <Input
            testID="annotation-browser-search"
            class="flex-1"
            value={filter().query}
            onChange={({ value }) => filter.update((current) => ({ ...current, query: value }))}
            placeholder={words().search}
            accessibilityLabel={words().search}
            style={{ fontSize: 12, color: colors.text, backgroundColor: 'transparent' }}
          />
        </View>
        <View class="flex-row justify-end" style={{ gap: 6 }}>
          <ToolButton
            testID="annotation-browser-filter"
            label={filtered() ? `${words().filter} · ${filterCount(filter())}` : words().filter}
            active={filtered()}
            onPress={(at) => openFilterMenu(props.outline(), at)}
          />
          <ToolButton
            testID="annotation-browser-group"
            label={words().group}
            active={filter().group !== 'none'}
            onPress={(at) => openGroupMenu(props.outline().length > 0, at)}
          />
          <DateRangeButton />
        </View>
      </View>
      <If
        when={rows().length > 0}
        else={
          <Text
            testID="annotation-browser-empty"
            style={{
              paddingVertical: 20,
              paddingHorizontal: 8,
              fontSize: 12,
              color: colors.secondary,
              textAlign: 'center',
            }}
          >
            {words().empty}
          </Text>
        }
      >
        <List
          testID="annotation-browser-list"
          class="flex-1"
          each={rows()}
          keyExtractor={(row) => row.key}
          estimatedItemSize={64}
          contentStyle={{ padding: 8, paddingBottom: props.bottomInset }}
        >
          {(row) => (
            <If
              when={row().type === 'header'}
              else={
                <ItemRow
                  item={(row() as Extract<Row, { type: 'item' }>).item}
                  index={() => itemRows().indexOf((row() as Extract<Row, { type: 'item' }>).item)}
                  count={() => itemRows().length}
                  itemAt={(index) => itemRows()[index]}
                />
              }
            >
              <View
                role="header"
                accessibilityLabel={(row() as Extract<Row, { type: 'header' }>).title}
                class="flex-row items-center"
                style={{ paddingHorizontal: 8, paddingTop: 10, paddingBottom: 4, gap: 6 }}
              >
                <If when={(row() as Extract<Row, { type: 'header' }>).swatch}>
                  <View
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: 4,
                      backgroundColor: (row() as Extract<Row, { type: 'header' }>).swatch,
                    }}
                  />
                </If>
                <Text
                  class="flex-1"
                  style={{ fontSize: 11, fontWeight: '600', color: colors.secondary }}
                >
                  {(row() as Extract<Row, { type: 'header' }>).title}
                </Text>
                <Text style={{ fontSize: 11, color: colors.tertiary }}>
                  {String((row() as Extract<Row, { type: 'header' }>).count)}
                </Text>
              </View>
            </If>
          )}
        </List>
      </If>
    </View>
  );
}
