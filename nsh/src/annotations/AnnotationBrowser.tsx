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
import filterLines from '../../assets/symbols/filter-lines.svg';
import selectChevron from '../../assets/symbols/select-chevron.svg';
import { createFocusGroup } from '../shell/focus-group';
import { DatePicker, Input } from 'nsh/base';
import { Menu } from 'nsh/desktop';
import type { OutlineItem, PdfInfo } from 'pdf-native';
import { showToast } from '../shell/Toast';
import { chrome, colors } from '../shell/theme';
import { symbols } from '../shell/symbols';
import { confirmAnnotationDelete } from '../shell/text-actions';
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
import { locateAnnotation } from './locate';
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
  const value = item.modifiedAt || (!item.dateUnknown && item.createdAt) || '';
  const date = new Date(value);
  return !value || Number.isNaN(date.getTime())
    ? strings().browser.unknownDate
    : date.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
}

/** Whether Electron's filter panel is open under the Filter button. */
const filtersOpen = signal(false);

type Choice = { value: string; label: string };

/** The choices of Electron's Type, Color and Chapter selects, All first. */
function filterChoices(outline: readonly OutlineItem[]) {
  const words = strings().browser;
  const all = { value: '', label: words.all };
  const used = [...new Set(annotations().items.map((item) => item.color.toLowerCase()))]
    .filter(Boolean)
    .sort();
  return {
    kind: [
      all,
      { value: 'highlight', label: words.highlight },
      { value: 'comment', label: words.commentKind },
    ],
    color: [all, ...used.map((color) => ({ value: color, label: colorName(color) }))],
    chapter: [
      all,
      ...outline.map((entry, index) => ({
        value: String(index),
        label: `${'  '.repeat(Math.min(entry.depth, 6))}${oneLine(entry.label)}`,
      })),
    ],
  } satisfies Record<string, Choice[]>;
}

/** Electron's bordered select capsule: the chosen value, its list a native menu as a `<select>`'s
 * on macOS. */
function SelectField(props: {
  testID: string;
  label: string;
  value: string;
  choices: Choice[];
  onChange: (value: string) => void;
}) {
  const shown = () =>
    props.choices.find((choice) => choice.value === props.value)?.label.trim() ?? props.value;
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={`${props.label}: ${shown()}`}
      onPress={(event) =>
        void Menu.popup(
          props.choices.map((choice) => ({
            label: choice.label,
            checked: choice.value === props.value,
            onSelect: () => props.onChange(choice.value),
          })),
          event.pagePosition,
        )
      }
      class="flex-1 flex-row items-center"
      style={{
        minHeight: 28,
        paddingLeft: 8,
        paddingRight: 9,
        gap: 6,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: chrome.border,
      }}
    >
      <Text class="flex-1" style={{ numberOfLines: 1, fontSize: 11, color: colors.secondary }}>
        {shown()}
      </Text>
      <Image src={selectChevron} style={{ width: 10, height: 10, tintColor: colors.secondary }} />
    </View>
  );
}

/** How an empty `<input type="date">` reads in the user's locale, as `mm/dd/yyyy`. */
function datePattern(): string {
  return new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(new Date(2000, 0, 1))
    .map((part) =>
      part.type === 'year'
        ? 'yyyy'
        : part.type === 'month'
          ? 'mm'
          : part.type === 'day'
            ? 'dd'
            : part.value,
    )
    .join('');
}

/** Electron's From or To `<input type="date">`: the day in a bordered capsule, picked from a
 * calendar; the clear button empties it. */
function DateField(props: {
  testID: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const shown = () => {
    if (!props.value) return datePattern();
    const [year, month, day] = props.value.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString(undefined, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  };
  return (
    <DatePicker
      cleanable
      value={props.value || null}
      onChange={({ value }) => props.onChange(typeof value === 'string' ? value : '')}
      accessibilityLabel={props.label}
      clearButton={<Text style={{ fontSize: 11, color: colors.secondary }}>×</Text>}
      clearButtonAccessibilityLabel={strings().browser.reset}
      offset={4}
      popupStyle={{
        padding: 10,
        borderRadius: 12,
        borderCurve: 'continuous',
        backgroundColor: chrome.raised,
        boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
      }}
      itemClass="h-7 min-w-7 items-center justify-center rounded-md corner-squircle selected:bg-accent"
      headerClass="flex-row items-center justify-between"
      rowClass="flex-row justify-between"
      class="flex-1 flex-row items-center"
      trigger={
        <View
          testID={props.testID}
          class="flex-1 flex-row items-center"
          style={{
            minHeight: 28,
            paddingHorizontal: 8,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: chrome.border,
          }}
        >
          <Text style={{ numberOfLines: 1, fontSize: 11, color: colors.secondary }}>{shown()}</Text>
        </View>
      }
    />
  );
}

/** One row of Electron's filter panel: the name in a 65-point column, the control after it. */
function FilterRow(props: { label: string; children: unknown }) {
  return (
    <View class="flex-row items-center" style={{ gap: 5 }}>
      <Text style={{ width: 65, numberOfLines: 1, fontSize: 11, color: colors.secondary }}>
        {props.label}
      </Text>
      {props.children as never}
    </View>
  );
}

/** Electron's filter panel (`.annotation-browser-filters`), open under the Filter button: Type,
 * Color, Chapter (when the document has contents), From and To, and Reset filters while any is
 * set. */
function FilterPanel(props: { outline: () => OutlineItem[] }) {
  const words = () => strings().browser;
  const choices = computed(() => filterChoices(props.outline()));
  const set = (change: Partial<BrowserFilter>) =>
    filter.update((value) => ({ ...value, ...change }));
  return (
    <View testID="annotation-browser-filters" style={{ gap: 6, paddingTop: 9, paddingBottom: 5 }}>
      <FilterRow label={words().kind}>
        <SelectField
          testID="annotation-browser-filter-kind"
          label={words().kind}
          value={filter().kind}
          choices={choices().kind}
          onChange={(kind) => set({ kind: kind as BrowserFilter['kind'] })}
        />
      </FilterRow>
      <FilterRow label={words().color}>
        <SelectField
          testID="annotation-browser-filter-color"
          label={words().color}
          value={filter().color}
          choices={choices().color}
          onChange={(color) => set({ color })}
        />
      </FilterRow>
      <If when={props.outline().length > 0}>
        <FilterRow label={words().chapter}>
          <SelectField
            testID="annotation-browser-filter-chapter"
            label={words().chapter}
            value={filter().chapter}
            choices={choices().chapter}
            onChange={(chapter) => set({ chapter })}
          />
        </FilterRow>
      </If>
      <FilterRow label={words().from}>
        <DateField
          testID="annotation-browser-from"
          label={words().from}
          value={filter().from}
          onChange={(from) => set({ from })}
        />
      </FilterRow>
      <FilterRow label={words().to}>
        <DateField
          testID="annotation-browser-to"
          label={words().to}
          value={filter().to}
          onChange={(to) => set({ to })}
        />
      </FilterRow>
      <If when={filterCount(filter()) > 0}>
        <View
          role="button"
          testID="annotation-browser-reset"
          accessibilityLabel={words().reset}
          onPress={() => set({ kind: '', color: '', chapter: '', from: '', to: '' })}
          style={{ alignSelf: 'flex-end', padding: 3 }}
        >
          <Text style={{ fontSize: 11, color: colors.secondary, textDecorationLine: 'underline' }}>
            {words().reset}
          </Text>
        </View>
      </If>
    </View>
  );
}

/** A grouping's name as Electron's Group select shows it. */
function groupLabel(group: BrowserGroup): string {
  const words = strings().browser;
  return {
    none: words.none,
    kind: words.kind,
    date: words.date,
    color: words.color,
    chapter: words.chapter,
  }[group];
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

/** Electron's Filter button: the three-line icon and the label, 28 tall, pressed while its panel
 * is open; it opens and closes the panel. */
function FilterButton(props: { label: string; active: boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      testID="annotation-browser-filter"
      accessibilityLabel={props.label}
      accessibilityState={{ expanded: props.active }}
      onPress={() => props.onPress()}
      class="flex-row items-center"
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{
        minHeight: 28,
        paddingHorizontal: 7,
        gap: 4,
        borderRadius: 14,
        backgroundColor: props.active ? chrome.pressed : 'transparent',
      }}
    >
      <Image src={filterLines} style={{ width: 14, height: 14, tintColor: colors.secondary }} />
      <Text style={{ fontSize: 11, color: colors.secondary }}>{props.label}</Text>
    </View>
  );
}

/** Electron's Group select: the chosen grouping in a bordered capsule with a chevron, 28 tall,
 * at most 110 wide. */
function GroupButton(props: {
  label: string;
  value: string;
  onPress: (at: { x: number; y: number }) => void;
}) {
  return (
    <View
      role="button"
      testID="annotation-browser-group"
      accessibilityLabel={`${props.label}: ${props.value}`}
      onPress={(event) => props.onPress(event.pagePosition)}
      class="flex-row items-center"
      style={{
        minHeight: 28,
        maxWidth: 110,
        paddingLeft: 8,
        paddingRight: 9,
        gap: 6,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: chrome.border,
      }}
    >
      <Text style={{ flexShrink: 1, numberOfLines: 1, fontSize: 11, color: colors.secondary }}>
        {props.value}
      </Text>
      <Image src={selectChevron} style={{ width: 10, height: 10, tintColor: colors.secondary }} />
    </View>
  );
}

type Row =
  | { type: 'header'; key: string; title: string; count: number; swatch?: string }
  | { type: 'item'; key: string; item: Annotation };

/** ↑ and ↓ between the focused annotation and its neighbours, as Electron's `sidebarKeyboard`. */
const itemArrows = createFocusGroup();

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
    locateAnnotation(props.item);
  };
  const menu = (at: { x: number; y: number }) =>
    popupGlassMenu(
      [
        {
          label: words.copy,
          testID: 'annotation-browser-copy',
          onSelect: () => {
            const value = [props.item.text, props.item.comment].filter(Boolean).join('\n\n');
            void Clipboard.writeText(value).then(() => showToast(words.browser.copied, 3000));
          },
        },
        {
          label: words.deleteItem,
          testID: 'annotation-browser-delete',
          onSelect: () =>
            void confirmAnnotationDelete(props.item.kind).then((confirmed) => {
              if (confirmed) removeAnnotation(props.item.id);
            }),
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
        locateAnnotation(props.itemAt(target)),
      )}
      accessibilityLabel={`${text() || comment()} · ${words.browser.page.replace('{page}', String(props.item.page + 1))}`}
      onPress={open}
      onContextMenu={(event) => menu(event.pagePosition)}
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{
        gap: 5,
        padding: 10,
        marginBottom: 4,
        borderRadius: 14,
      }}
    >
      <View class="flex-row items-center" style={{ gap: 4 }}>
        <View
          style={{
            width: 10,
            height: 10,
            borderRadius: 5,
            borderWidth: 1,
            borderColor: 'rgba(0,0,0,0.13)',
            backgroundColor: props.item.kind === 'comment' ? '#8e8e93' : props.item.color,
          }}
        />
        <Text
          testID={`annotation-browser-meta-${props.item.id}`}
          class="flex-1"
          style={{ fontSize: 10, color: colors.secondary }}
        >
          {[
            props.item.origin === 'translation' ? words.browser.translation : words.browser.source,
            words.browser.pageMeta.replace('{page}', String(props.item.page + 1)),
            formatDate(props.item),
          ].join(' · ')}
        </Text>
      </View>
      <If when={text()}>
        <Text style={{ numberOfLines: 4, fontSize: 12, color: colors.text }}>{text()}</Text>
      </If>
      <If when={props.item.comment}>
        <Text style={{ numberOfLines: 4, fontSize: 12, color: colors.text }}>
          {props.item.comment}
        </Text>
      </If>
      <If when={!text() && !props.item.comment}>
        <Text style={{ fontSize: 12, color: colors.text }}>
          {props.item.kind === 'comment' ? words.browser.commentKind : words.browser.highlight}
        </Text>
      </If>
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
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: chrome.border,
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
            style={{ fontSize: 11, color: colors.text, backgroundColor: 'transparent' }}
          />
        </View>
        <View class="flex-row items-center justify-between" style={{ gap: 6 }}>
          <FilterButton
            label={filtered() ? `${words().filter} · ${filterCount(filter())}` : words().filter}
            active={filtersOpen()}
            onPress={() => filtersOpen.update((open) => !open)}
          />
          <GroupButton
            label={words().group}
            value={groupLabel(filter().group)}
            onPress={(at) => openGroupMenu(props.outline().length > 0, at)}
          />
        </View>
        <If when={filtersOpen()}>
          <FilterPanel outline={props.outline} />
        </If>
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
          contentStyle={{
            paddingVertical: 10,
            paddingHorizontal: 10,
            paddingBottom: props.bottomInset,
          }}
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
                      borderCurve: 'continuous',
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
