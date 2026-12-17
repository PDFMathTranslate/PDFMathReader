import {
  computed,
  effect,
  Image,
  keymap,
  List,
  type ListRef,
  pixelRatio,
  type PressEvent,
  resource,
  signal,
  Text,
  untracked,
  View,
} from 'nsh';
import { Menu } from 'nsh/desktop';
import { Pdf, type PdfInfo } from 'pdf-native';
import { viewMode } from '../reader/mode';
import { activeTab, currentPage, pageScale, showPage, type Tab, toolbarHeight } from '../session';
import { colors, fills, PAGE_GUTTER } from '../shell/theme';
import {
  copyPages,
  editDocument,
  editing,
  type EditOutcome,
  pageClipboard,
  redoEdit,
  type SourcePage,
  undoEdit,
} from './edits';
import {
  buildGalleryLayout,
  deletePages,
  GALLERY_PADDING,
  type GalleryFrame,
  type GalleryRow,
  galleryStep,
  LABEL_HEIGHT,
  menuGap,
  type MoveAction,
  movePages,
  ROW_GAP,
  span,
  type StepKey,
} from './order';
import { gt } from './strings';

/** The page gallery: a contact sheet of every page, as the Electron app's `PageGallery.vue`.
 * Pages are selected with clicks (⌘ adds or removes one, Shift extends from the last clicked)
 * and the arrow keys, dragged into a new place, copied, pasted, duplicated, turned and
 * deleted; every change is saved as the tab's document (`edits.ts`), and ⌘Z / ⇧⌘Z undo and
 * redo it. A double click, Return or Space reads the page; Escape goes back to reading. */

const RENDER_STEP = 128;
const RING_INSET = 7;
const SHADOW =
  '0 0 0 0.5px rgba(0,0,0,0.1), 0 0.5px 1px rgba(0,0,0,0.12), 0 2px 5px rgba(0,0,0,0.1), 0 6px 16px rgba(0,0,0,0.08)';
const LIFTED_SHADOW =
  '0 0 0 0.5px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.08), 0 4px 10px rgba(0,0,0,0.1), 0 14px 34px rgba(0,0,0,0.16)';
const DRAG_KIND = 'pdfmathreader/gallery-pages';
const PAGE_FRAME = 2;

interface GalleryDrag {
  kind: typeof DRAG_KIND;
  doc: string;
  pages: number[];
}

function isGalleryDrag(value: unknown, doc: string): value is GalleryDrag {
  const drag = value as GalleryDrag | null;
  return drag?.kind === DRAG_KIND && drag.doc === doc && Array.isArray(drag.pages);
}

/** The page a tile shows: a page of the open document, or while an edit is saved, the page of
 * the document it is made from. */
interface Shown {
  doc: string;
  page: number;
  width: number;
  height: number;
}

interface GalleryState {
  doc: () => PdfInfo;
  shown: () => Shown[];
  layout: () => ReturnType<typeof buildGalleryLayout>;
  marked: () => Set<number>;
  focus: () => number;
  caret: () => number | null;
  lifted: () => Set<number>;
  press: (event: PressEvent, index: number) => void;
  menu: (index: number, at: { x: number; y: number }) => void;
  dragValue: (index: number) => GalleryDrag;
  over: (index: number, gap: number | null, value: unknown) => void;
  leave: (index: number) => void;
  drop: (value: unknown, gap: number) => void;
}

function Tile(props: { index: () => number; row: () => GalleryRow; state: GalleryState }) {
  const state = props.state;
  const frame = (): GalleryFrame | undefined => state.layout().frames[props.index()];
  const shown = () => state.shown()[props.index()];
  const selected = () => state.marked().has(props.index());
  const cellHeight = () => props.row().imageHeight + LABEL_HEIGHT;
  const pixels = () =>
    Math.ceil(((frame()?.width ?? 150) * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const image = resource(
    () => shown() && { id: shown().doc, index: shown().page, pixels: pixels() },
    (request) => Pdf.renderPage(request.id, request.index, request.pixels),
  );
  let lastPath: string | null = null;
  const src = computed(() => {
    const path = image();
    if (path) lastPath = path;
    return lastPath;
  });
  const gapAt = (x: number, width: number) => (x < width / 2 ? props.index() : props.index() + 1);
  const caretBefore = () => state.caret() === props.index();
  const caretAfter = () =>
    state.caret() === props.index() + 1 && props.index() === props.row().end - 1;
  const preview = () => {
    const count = state.dragValue(props.index()).pages.length;
    const box = frame();
    return (
      <View style={{ width: box?.width ?? 0, height: box?.height ?? 0 }}>
        {[2, 1]
          .filter((layer) => layer < count)
          .map((layer) => (
            <View
              class="absolute inset-0 bg-white"
              style={{
                boxShadow: LIFTED_SHADOW,
                transform: [
                  { translateX: layer * 5 },
                  { translateY: layer * 4 },
                  { rotate: `${layer * 2.5}deg` },
                ],
              }}
            />
          ))}
        <View class="absolute inset-0 bg-white" style={{ boxShadow: LIFTED_SHADOW }}>
          <If when={src()}>
            {(path) => (
              <Image src={path()} style={{ width: box?.width ?? 0, height: box?.height ?? 0 }} />
            )}
          </If>
        </View>
        <If when={count > 1}>
          <View
            class="absolute items-center justify-center"
            style={{
              top: -10,
              right: -10,
              minWidth: 24,
              height: 24,
              paddingHorizontal: 7,
              borderRadius: 12,
              backgroundColor: colors.accent,
            }}
          >
            <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '600' }}>
              {String(count)}
            </Text>
          </View>
        </If>
      </View>
    );
  };
  return (
    <View
      role="option"
      testID={`gallery-page-${props.index() + 1}`}
      accessibilityLabel={gt('page', { page: props.index() + 1 })}
      accessibilityState={{ selected: selected() }}
      onPress={(event) => state.press(event, props.index())}
      onContextMenu={(event) => state.menu(props.index(), event.pagePosition)}
      dragValue={state.dragValue(props.index())}
      dragPreview={preview()}
      canDrop={(value) => isGalleryDrag(value, state.doc().id)}
      onDragEnter={({ value }) => state.over(props.index(), null, value)}
      onDragOver={({ value, x, width }) => state.over(props.index(), gapAt(x, width), value)}
      onDragLeave={() => state.leave(props.index())}
      onDrop={({ value, x, width }) => state.drop(value, gapAt(x, width))}
      style={{ width: state.layout().cell, height: cellHeight() }}
    >
      <If when={frame()}>
        {(box) => (
          <>
            <View
              testID={selected() ? 'gallery-ring' : undefined}
              class="absolute"
              style={{
                left: box().x - RING_INSET,
                top: box().y - RING_INSET,
                width: box().width + RING_INSET * 2,
                height: box().height + RING_INSET * 2,
                borderWidth: 3,
                borderColor: colors.accent,
                borderRadius: 9,
                opacity: selected() ? 1 : 0,
                transform: [{ scale: selected() ? 1 : 0.96 }],
                transitionProperty: 'opacity, transform',
                transitionDuration: 180,
                transitionTimingFunction: 'ease-out',
                pointerEvents: 'none',
              }}
            />
            <View
              class="absolute bg-white"
              style={{
                left: box().x,
                top: box().y,
                width: box().width,
                height: box().height,
                boxShadow: SHADOW,
                opacity: state.lifted().has(props.index()) ? 0.35 : 1,
                transitionProperty: 'opacity',
                transitionDuration: 160,
              }}
            >
              <If when={src()}>
                {(path) => (
                  <Image src={path()} style={{ width: box().width, height: box().height }} />
                )}
              </If>
            </View>
          </>
        )}
      </If>
      <View
        class="absolute left-0 right-0 items-center"
        style={{ top: props.row().imageHeight + 14, pointerEvents: 'none' }}
      >
        <View
          style={{
            minWidth: 22,
            paddingHorizontal: 8,
            paddingVertical: 2,
            borderRadius: 8,
            backgroundColor: selected() ? colors.accent : 'transparent',
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '600',
              lineHeight: 22,
              textAlign: 'center',
              color: selected() ? '#ffffff' : 'rgba(29,29,31,0.82)',
            }}
          >
            {String(props.index() + 1)}
          </Text>
        </View>
      </View>
      <If when={caretBefore() || caretAfter()}>
        <View
          testID="gallery-caret"
          class="absolute"
          style={{
            left: caretBefore() ? -2 : state.layout().cell - 2,
            top: 0,
            width: 4,
            height: props.row().imageHeight,
            borderRadius: 2,
            backgroundColor: colors.accent,
            boxShadow: '0 0 0 3px rgba(0,122,255,0.22)',
            pointerEvents: 'none',
          }}
        />
      </If>
    </View>
  );
}

function RowView(props: { row: () => GalleryRow; state: GalleryState }) {
  const indices = () => span(props.row().start, props.row().end - 1);
  return (
    <View class="flex-row" style={{ paddingHorizontal: GALLERY_PADDING }}>
      <Each of={indices()}>
        {(index) => <Tile index={index} row={props.row} state={props.state} />}
      </Each>
    </View>
  );
}

/** The scroll offset at which `PageArea` shows the top of page `index`, as its `tops` do. */
function readerOffset(doc: PdfInfo, index: number): number {
  const scale = pageScale();
  let top = 0;
  for (let page = 0; page < index; page++)
    top += doc.pages[page].height * scale + PAGE_FRAME + PAGE_GUTTER;
  return top;
}

export function GalleryView(props: { doc: () => PdfInfo }) {
  const tab: Tab = untracked(activeTab);
  const viewport = signal({ width: 0, height: 0 });
  const scrollTop = signal(0);
  const start = Math.min(untracked(currentPage), untracked(props.doc).pages.length - 1);
  const marked = signal(new Set([Math.max(0, start)]));
  const focus = signal(Math.max(0, start));
  let anchor = untracked(focus);
  const caret = signal<number | null>(null);
  const lifted = signal(new Set<number>());
  const held = signal<Shown[] | null>(null);
  const status = signal<string | null>(null);
  let statusTimer: ReturnType<typeof setTimeout> | undefined;
  let hovering: number | null = null;
  let list: ListRef | undefined;

  const shown = computed<Shown[]>(
    () =>
      held() ??
      props.doc().pages.map((size, page) => ({
        doc: props.doc().id,
        page,
        width: size.width,
        height: size.height,
      })),
  );
  const layout = computed(() => buildGalleryLayout(shown(), viewport().width));
  const count = () => shown().length;
  const focused = () => Math.max(0, Math.min(focus(), count() - 1));
  const busy = () => editing() || held() !== null;

  const rowTop = (row: number) => {
    let top = toolbarHeight() + GALLERY_PADDING;
    for (const each of layout().rows.slice(0, row))
      top += each.imageHeight + LABEL_HEIGHT + ROW_GAP;
    return top;
  };
  const rowHeight = (row: number) => (layout().rows[row]?.imageHeight ?? 0) + LABEL_HEIGHT;
  const rowOf = (index: number) => layout().frames[index]?.row ?? 0;
  const centeredOffset = (index: number) =>
    Math.max(0, rowTop(rowOf(index)) + rowHeight(rowOf(index)) / 2 - viewport().height / 2);

  /** Scrolls the row of `index` into view, below the toolbar. */
  const reveal = (index: number) => {
    const row = rowOf(index);
    const top = rowTop(row);
    const bottom = top + rowHeight(row);
    const visibleTop = scrollTop() + toolbarHeight();
    const visibleBottom = scrollTop() + viewport().height;
    if (top - 12 < visibleTop)
      list?.scrollToOffset({ offset: Math.max(0, top - toolbarHeight() - 12), animated: true });
    else if (bottom + 12 > visibleBottom)
      list?.scrollToOffset({ offset: bottom + 12 - viewport().height, animated: true });
  };

  const say = (message: string) => {
    status.set(message);
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => status.set(null), 1800);
  };

  const mark = (pages: number[], at = pages[0]) => {
    marked.set(new Set(pages));
    focus.set(at);
    anchor = at;
  };
  const markedPages = () =>
    [...marked()].filter((index) => index >= 0 && index < count()).sort((a, b) => a - b);

  /** Back to reading at page `index`. */
  const choose = (index: number) => {
    if (busy()) return;
    const doc = untracked(props.doc);
    tab.scrollOffset = readerOffset(doc, index);
    showPage(index);
    viewMode.set('pages');
  };
  const leave = () => {
    if (busy()) return;
    viewMode.set('pages');
  };

  const finish = (outcome: EditOutcome | null) => {
    held.set(null);
    if (!outcome) return;
    say(gt(outcome.message));
    if ('selection' in outcome && outcome.selection.length) {
      const total = untracked(props.doc).pages.length;
      const selection = outcome.selection.filter((index) => index < total);
      if (selection.length) {
        mark(selection, selection[0]);
        reveal(selection[0]);
      }
    }
  };

  /** Saves the document `pages` makes, showing it at once from the current images. */
  const arrange = async (pages: SourcePage[], selection: number[]) => {
    if (busy()) return;
    const doc = untracked(props.doc);
    const previous = markedPages();
    held.set(
      pages.map((page) => ({
        doc: page.doc,
        page: page.page,
        width: page.size.width,
        height: page.size.height,
      })),
    );
    mark(selection, selection[0]);
    let outcome: EditOutcome | null = null;
    try {
      outcome = await editDocument(tab, doc, pages, previous, selection);
    } catch (error) {
      held.set(null);
      mark(previous, previous[0]);
      say(String(error instanceof Error ? error.message : error));
      return;
    }
    finish(outcome);
  };

  const fromOrder = (order: number[]): SourcePage[] => {
    const doc = untracked(props.doc);
    return order.map((page) => ({ doc: doc.id, page, turns: 0, size: doc.pages[page] }));
  };
  const positions = (order: number[], pages: number[]) =>
    pages.map((page) => order.indexOf(page)).filter((index) => index >= 0);

  const move = (pages: number[], gap: number) => {
    const order = movePages(count(), pages, gap);
    if (order) void arrange(fromOrder(order), positions(order, pages));
  };
  const moveBy = (action: MoveAction) => {
    const pages = markedPages();
    if (pages.length) move(pages, menuGap(count(), pages, action));
  };

  const copy = () => {
    const pages = markedPages();
    if (busy() || !pages.length) return;
    void copyPages(untracked(props.doc), pages);
  };

  /** Pastes after the last selected page; `duplicate` pastes the selection itself when nothing
   * has been copied. */
  const paste = async ({ duplicate = false } = {}) => {
    if (busy()) return;
    const pages = markedPages();
    const after = pages.at(-1) ?? focused();
    const doc = untracked(props.doc);
    if (duplicate && !untracked(pageClipboard)) await copyPages(doc, pages);
    const clipboard = untracked(pageClipboard);
    if (!clipboard?.pages.length) return;
    const inserted: SourcePage[] = clipboard.pages.map((page, index) => ({
      doc: clipboard.doc,
      page,
      turns: 0,
      size: clipboard.sizes[index],
    }));
    const order = fromOrder(span(0, count() - 1));
    order.splice(after + 1, 0, ...inserted);
    void arrange(order, span(after + 1, after + inserted.length));
  };

  /** Deletes the selection; the page after it takes the selection. */
  const remove = () => {
    const pages = markedPages();
    const order = pages.length ? deletePages(count(), pages) : null;
    if (busy() || !order) return;
    const after = order.findIndex((page) => page > pages[0]);
    void arrange(fromOrder(order), [after < 0 ? order.length - 1 : after]);
  };

  /** Turns the selected pages clockwise (`turns` 1) or counterclockwise (3). */
  const rotate = (turns: number) => {
    const pages = markedPages();
    if (busy() || !pages.length) return;
    const order = fromOrder(span(0, count() - 1)).map((page) =>
      pages.includes(page.page) ? { ...page, turns } : page,
    );
    void arrange(order, pages);
  };

  const undo = async () => {
    if (busy()) return;
    finish(await undoEdit(tab, untracked(props.doc)));
  };
  const redo = async () => {
    if (busy()) return;
    finish(await redoEdit(tab, untracked(props.doc)));
  };

  const step = (key: StepKey, extend: boolean) => {
    if (busy()) return;
    const next = galleryStep(layout().columns, count(), focused(), key);
    if (extend) {
      marked.set(new Set(span(anchor, next)));
      focus.set(next);
    } else mark([next]);
    reveal(next);
  };

  effect(() =>
    keymap.bind(
      {
        'mod+a': () => marked.set(new Set(span(0, count() - 1))),
        'mod+c': copy,
        'mod+v': () => void paste(),
        'mod+d': () => void paste({ duplicate: true }),
        'mod+z': () => void undo(),
        'mod+shift+z': () => void redo(),
        backspace: remove,
        delete: remove,
        'mod+backspace': remove,
        escape: leave,
        enter: () => choose(focused()),
        space: () => choose(focused()),
        ...Object.fromEntries(
          (
            [
              ['left', 'ArrowLeft'],
              ['right', 'ArrowRight'],
              ['up', 'ArrowUp'],
              ['down', 'ArrowDown'],
              ['home', 'Home'],
              ['end', 'End'],
            ] as const
          ).flatMap(([key, name]) => [
            [key, () => step(name, false)],
            [`shift+${key}`, () => step(name, true)],
          ]),
        ),
      },
      { when: 'notEditing' },
    ),
  );

  const state: GalleryState = {
    doc: props.doc,
    shown,
    layout,
    marked,
    focus,
    caret,
    lifted,
    press(event, index) {
      if (busy()) return;
      if (event.clickCount >= 2) {
        mark([index]);
        choose(index);
      } else if (event.modifiers.platform || event.modifiers.control) {
        const next = new Set(marked());
        if (next.has(index) && next.size > 1) next.delete(index);
        else next.add(index);
        marked.set(next);
        focus.set(index);
        anchor = index;
      } else if (event.modifiers.shift) {
        marked.set(new Set(span(anchor, index)));
        focus.set(index);
      } else mark([index]);
    },
    menu(index, at) {
      if (busy()) return;
      if (marked().has(index)) focus.set(index);
      else mark([index]);
      const pages = markedPages();
      const total = count();
      const clipboard = untracked(pageClipboard)?.pages.length ?? 0;
      const several = pages.length > 1;
      void Menu.popup(
        [
          { label: gt(several ? 'copyPages' : 'copyPage'), shortcut: 'mod+c', onSelect: copy },
          {
            label: gt(clipboard > 1 ? 'pastePages' : 'pastePage'),
            shortcut: 'mod+v',
            disabled: clipboard === 0,
            onSelect: () => void paste(),
          },
          {
            label: gt('duplicate'),
            shortcut: 'mod+d',
            onSelect: () => void paste({ duplicate: true }),
          },
          { type: 'separator' },
          {
            label: gt('moveFirst'),
            disabled: !movePages(total, pages, 0),
            onSelect: () => moveBy('move-first'),
          },
          {
            label: gt('moveEarlier'),
            disabled: !movePages(total, pages, 0),
            onSelect: () => moveBy('move-earlier'),
          },
          {
            label: gt('moveLater'),
            disabled: !movePages(total, pages, total),
            onSelect: () => moveBy('move-later'),
          },
          {
            label: gt('moveLast'),
            disabled: !movePages(total, pages, total),
            onSelect: () => moveBy('move-last'),
          },
          { type: 'separator' },
          { label: gt('rotateRight'), onSelect: () => rotate(1) },
          { label: gt('rotateLeft'), onSelect: () => rotate(3) },
          { type: 'separator' },
          {
            label: gt(several ? 'deletePages' : 'deletePage'),
            shortcut: 'backspace',
            disabled: !deletePages(total, pages),
            onSelect: remove,
          },
        ],
        at,
      );
    },
    dragValue(index) {
      const pages = marked().has(index) ? markedPages() : [index];
      return { kind: DRAG_KIND, doc: props.doc().id, pages };
    },
    over(index, gap, value) {
      if (!isGalleryDrag(value, untracked(props.doc).id) || busy()) return;
      hovering = index;
      if (untracked(lifted).size === 0) {
        lifted.set(new Set(value.pages));
        if (!value.pages.every((page) => untracked(marked).has(page))) mark(value.pages);
      }
      if (gap !== null) caret.set(movePages(count(), value.pages, gap) ? gap : null);
    },
    leave(index) {
      if (hovering !== index) return;
      hovering = null;
      setTimeout(() => {
        if (hovering !== null) return;
        caret.set(null);
        lifted.set(new Set());
      }, 60);
    },
    drop(value, gap) {
      hovering = null;
      caret.set(null);
      lifted.set(new Set());
      if (isGalleryDrag(value, untracked(props.doc).id)) move(value.pages, gap);
    },
  };

  return (
    <View
      testID="gallery"
      role="listbox"
      accessibilityLabel={gt('gallery')}
      class="flex-1"
      style={{ backgroundColor: fills.pageArea }}
      onLayout={(event) =>
        viewport.set({ width: event.bounds.size.width, height: event.bounds.size.height })
      }
    >
      <If when={viewport().width > 0}>
        <List
          testID="gallery-rows"
          ref={(node) => (list = node)}
          class="flex-1"
          each={layout().rows}
          keyExtractor={(row) => `row-${row.index}`}
          estimatedItemSize={260}
          contentOffset={{ y: untracked(() => centeredOffset(untracked(focus))) }}
          contentStyle={{
            paddingTop: toolbarHeight() + GALLERY_PADDING,
            paddingBottom: GALLERY_PADDING,
            gap: ROW_GAP,
          }}
          onScroll={(event) => scrollTop.set(event.offset.y)}
        >
          {(row) => <RowView row={row} state={state} />}
        </List>
      </If>
      <If when={status()}>
        {(text) => (
          <View
            testID="gallery-status"
            role="status"
            class="absolute items-center"
            style={{ left: 0, right: 0, bottom: 24, pointerEvents: 'none' }}
          >
            <View
              style={{
                paddingHorizontal: 14,
                paddingVertical: 7,
                borderRadius: 16,
                backgroundColor: 'rgba(29,29,31,0.78)',
              }}
            >
              <Text style={{ color: '#ffffff', fontSize: 13, fontWeight: '500' }}>{text()}</Text>
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
