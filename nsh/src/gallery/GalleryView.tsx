import {
  batch,
  cleanup,
  computed,
  createMotion,
  effect,
  Image,
  keymap,
  LayoutAnimation,
  List,
  type ListRef,
  pixelRatio,
  type PressEvent,
  reduceMotion,
  resource,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
} from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { viewMode } from '../reader/mode';
import { activeTab, currentPage, showPage, type Tab, toolbarHeight } from '../session';
import { colors, fills } from '../shell/theme';
import {
  copyPages,
  editDocument,
  editing,
  type EditOutcome,
  lastMove,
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
import { DURATION, GALLERY_BEZIER, GALLERY_EASE, galleryColors } from './motion';
import { type Frame, landingFrame, readerPageFrame } from './flight';
import { slow } from '../shell/motion';
import { overlayGlass } from '../shell/theme';
import { glassStyle, popupGlassMenu } from '../ui-glass';
import { gt } from './strings';

/** The page gallery: a contact sheet of every page, as the Electron app's `PageGallery.vue`.
 * Pages are selected with clicks (⌘ adds or removes one, Shift extends from the last clicked)
 * and the arrow keys, dragged into a new place, copied, pasted, duplicated, turned and
 * deleted; every change is saved as the tab's document (`edits.ts`), and ⌘Z / ⇧⌘Z undo and
 * redo it. A double click, Return or Space reads the page; Escape goes back to reading.
 *
 * Motion follows Electron's `page-gallery-motion.mjs`: the gallery fades in while its tiles
 * ripple out from the current page; an edit slides moved pages from where they were (a layout
 * animation within a row, a shared element across rows, as every tile keeps an identity of its
 * own, its slot, that follows its page through edits, undo and redo); pasted pages grow in
 * place; deleted ones shrink away; copied ones dip; and the insertion caret glides between
 * gaps. When the user asks for less motion, every change lands at once. */

const RENDER_STEP = 128;
const RING_INSET = 7;
/** How long tiles made after the gallery opens still ripple in with it. */
const OPENING = 400;
const CACHED_PATHS = 4000;
const DRAG_KIND = 'pdfmathreader/gallery-pages';

interface GalleryDrag {
  kind: typeof DRAG_KIND;
  doc: string;
  pages: number[];
}

function isGalleryDrag(value: unknown, doc: string): value is GalleryDrag {
  const drag = value as GalleryDrag | null;
  return drag?.kind === DRAG_KIND && drag.doc === doc && Array.isArray(drag.pages);
}

/** Rendered images by document, page and width: a tile made again (its page moved to another
 * row) shows its image from its first frame. */
const renderedPaths = new Map<string, string>();
const renderKey = (doc: string, page: number, pixels: number) => `${doc}:${page}@${pixels}`;

let galleries = 0;

/** The gallery's commands while one is open, for the Edit menu. */
export interface GalleryCommands {
  selectAll(): void;
  copy(): void;
  paste(): void;
  duplicate(): void;
  remove(): void;
  /** Whether the page clipboard holds pages to paste. */
  canPaste(): boolean;
  /** Whether a page is selected. */
  hasSelection(): boolean;
}

export const galleryCommands = signal<GalleryCommands | null>(null);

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
  lifted: () => Set<number>;
  focused: () => number;
  /** Whether the gallery is opening: tiles made now ripple in. */
  opening: () => boolean;
  /** The page whose copy flies between the reader and its tile: its tile hides until it lands. */
  flying: () => number | null;
  /** Whether the gallery is going back to the reader: tiles ripple away. */
  leaving: () => boolean;
  /** Slots of pages an edit inserted, with how long each waits before it grows in. */
  appearing: Map<string, number>;
  /** Pages just copied, to dip once each time `tick` changes. */
  pulse: () => { pages: Set<number>; tick: number };
  press: (event: PressEvent, index: number) => void;
  menu: (index: number, at: { x: number; y: number }) => void;
  dragValue: (index: number) => GalleryDrag;
  over: (index: number, gap: number | null, value: unknown) => void;
  leave: (index: number) => void;
  drop: (value: unknown, gap: number) => void;
}

function Tile(props: {
  slot: string;
  index: () => number;
  row: () => GalleryRow;
  state: GalleryState;
}) {
  const state = props.state;
  const frame = (): GalleryFrame | undefined => state.layout().frames[props.index()];
  const shown = () => state.shown()[props.index()];
  const selected = () => state.marked().has(props.index());
  const cellHeight = () => props.row().imageHeight + LABEL_HEIGHT;
  const pixels = () =>
    Math.ceil(((frame()?.width ?? 150) * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const image = resource(
    () => shown() && { id: shown().doc, index: shown().page, pixels: pixels() },
    async (request) => {
      const path = await Pdf.renderPage(request.id, request.index, request.pixels);
      if (renderedPaths.size > CACHED_PATHS) renderedPaths.clear();
      renderedPaths.set(renderKey(request.id, request.index, request.pixels), path);
      return path;
    },
  );
  const first = untracked(shown);
  let lastPath: string | null = first
    ? (renderedPaths.get(renderKey(first.doc, first.page, untracked(pixels))) ?? null)
    : null;
  const src = computed(() => {
    const path = image();
    if (path) lastPath = path;
    return lastPath;
  });
  const gapAt = (x: number, width: number) => (x < width / 2 ? props.index() : props.index() + 1);

  const motion = createMotion();
  const appear = state.appearing.get(props.slot);
  if (appear !== undefined) {
    state.appearing.delete(props.slot);
    void motion.play({
      duration: DURATION.appear,
      delay: appear,
      easing: GALLERY_BEZIER,
      keyframes: { opacity: [0, 1], scale: [0.86, 1] },
    });
  } else if (untracked(state.opening)) {
    const columns = untracked(state.layout).columns;
    const index = untracked(props.index);
    const focus = untracked(state.focused);
    if (index !== focus) {
      const rows = Math.abs(Math.floor(index / columns) - Math.floor(focus / columns));
      const across = Math.abs((index % columns) - (focus % columns));
      void motion.play({
        duration: DURATION.ripple,
        delay: Math.min(DURATION.rippleDelay, Math.hypot(rows, across) * DURATION.rippleStep),
        easing: GALLERY_BEZIER,
        keyframes: { opacity: [0, 1], scale: [0.9, 1], translateY: [10, 0] },
      });
    }
  }
  effect(() => {
    if (!state.leaving()) return;
    const index = untracked(props.index);
    const focus = untracked(state.flying) ?? untracked(state.focused);
    if (index === focus || untracked(reduceMotion)) return;
    const columns = untracked(state.layout).columns;
    const rows = Math.abs(Math.floor(index / columns) - Math.floor(focus / columns));
    const across = Math.abs((index % columns) - (focus % columns));
    const delay = Math.min(DURATION.rippleDelay, Math.hypot(rows, across) * DURATION.rippleStep);
    untracked(
      () =>
        void motion.play({
          duration: DURATION.leave,
          delay: Math.max(0, DURATION.leave / 2 - delay / 2),
          easing: GALLERY_BEZIER,
          keyframes: { opacity: [1, 0], scale: [1, 0.9], translateY: [0, 10] },
        }),
    );
  });
  const dip = createMotion();
  let pulsed = untracked(state.pulse).tick;
  effect(() => {
    const pulse = state.pulse();
    if (pulse.tick === pulsed) return;
    pulsed = pulse.tick;
    if (pulse.pages.has(untracked(props.index)))
      void dip.play({
        duration: DURATION.copy,
        easing: GALLERY_BEZIER,
        keyframes: { scale: [1, 0.95, 1] },
      });
  });

  const preview = () => {
    const count = state.dragValue(props.index()).pages.length;
    const box = frame();
    return (
      <View
        style={{
          width: box?.width ?? 0,
          height: box?.height ?? 0,
          transform: [{ scale: 1.04 }, { rotate: '-1.5deg' }],
        }}
      >
        {[2, 1]
          .filter((layer) => layer < count)
          .map((layer) => (
            <View
              class="absolute inset-0"
              style={{
                backgroundColor: galleryColors.paper,
                boxShadow: galleryColors.liftedShadow,
                transform: [
                  { translateX: layer * 5 },
                  { translateY: layer * 4 },
                  { rotate: `${layer * 2.5}deg` },
                ],
              }}
            />
          ))}
        <View
          class="absolute inset-0"
          style={{ backgroundColor: galleryColors.paper, boxShadow: galleryColors.liftedShadow }}
        >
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
              boxShadow: '0 1px 3px rgba(0,0,0,0.25)',
            }}
          >
            <Text style={{ color: galleryColors.onAccent, fontSize: 13, fontWeight: '600' }}>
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
      sharedElement={props.slot}
      sharedTransition={{ type: 'bezier', bezier: GALLERY_BEZIER, duration: DURATION.settle }}
      style={{ width: state.layout().cell, height: cellHeight(), ...motion.style }}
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
                transitionDuration: DURATION.ring,
                transitionTimingFunction: GALLERY_EASE,
                pointerEvents: 'none',
              }}
            />
            <View
              class="absolute"
              style={{
                left: box().x,
                top: box().y,
                width: box().width,
                height: box().height,
                backgroundColor: galleryColors.paper,
                boxShadow: galleryColors.shadow,
                opacity:
                  state.flying() === props.index()
                    ? 0
                    : state.lifted().has(props.index())
                      ? 0.35
                      : 1,
                transitionProperty: 'opacity',
                transitionDuration: DURATION.lifted,
                transform: dip.transform,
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
            transitionProperty: 'background-color',
            transitionDuration: DURATION.label,
            transitionTimingFunction: 'ease',
          }}
        >
          <Text
            style={{
              fontSize: 16,
              fontWeight: '600',
              lineHeight: 22,
              textAlign: 'center',
              color: selected() ? galleryColors.onAccent : galleryColors.number,
              transitionProperty: 'color',
              transitionDuration: DURATION.label,
              transitionTimingFunction: 'ease',
            }}
          >
            {String(props.index() + 1)}
          </Text>
        </View>
      </View>
    </View>
  );
}

/** A page's copy in flight: it sits on its destination and starts moved and scaled onto its
 * source, then settles, lifting off the sheet midway (`flyPage` in Electron's
 * `page-gallery-motion.mjs`). */
function FlyingPage(props: {
  flight: () => { src: string; from: Frame; to: Frame; duration: number };
}) {
  const { src, from, to, duration } = untracked(props.flight);
  const motion = createMotion({
    enter: {
      duration,
      easing: GALLERY_BEZIER,
      keyframes: {
        translateX: [from.x + from.width / 2 - (to.x + to.width / 2), 0],
        translateY: [from.y + from.height / 2 - (to.y + to.height / 2), 0],
        scale: [from.width / to.width, 1],
      },
    },
  });
  return (
    <View
      testID="gallery-flight"
      class="absolute"
      style={{
        left: to.x,
        top: to.y,
        width: to.width,
        height: to.height,
        backgroundColor: galleryColors.paper,
        boxShadow: galleryColors.liftedShadow,
        pointerEvents: 'none',
        ...motion.style,
      }}
    >
      <Image src={src} style={{ width: to.width, height: to.height }} />
    </View>
  );
}

function RowView(props: { row: () => GalleryRow; slots: () => string[]; state: GalleryState }) {
  const slots = () => props.slots().slice(props.row().start, props.row().end);
  return (
    <View class="flex-row" style={{ paddingHorizontal: GALLERY_PADDING }}>
      <Each of={slots()}>
        {(slot, position) => (
          <Tile
            slot={untracked(slot)}
            index={() => props.row().start + position()}
            row={props.row}
            state={props.state}
          />
        )}
      </Each>
    </View>
  );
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
  let caretView: ViewRef | undefined;
  const opening = signal(true);
  const flying = signal<number | null>(null);
  const leaving = signal(false);
  /** The copy of a page in flight between the reader and its tile, in the gallery's frame. */
  const flight = signal<{ src: string; from: Frame; to: Frame; duration: number } | null>(null);
  const appearing = new Map<string, number>();
  const pulse = signal({ pages: new Set<number>(), tick: 0 });
  const rootMotion = createMotion({
    enter: { duration: DURATION.open, easing: 'easeOut', keyframes: { opacity: [0, 1] } },
  });

  /** Every tile's identity, by position: a slot follows its page through edits, undo and redo,
   * so the tile showing it moves instead of being made again. */
  const instance = ++galleries;
  let slotCount = 0;
  const freshSlot = () => `gallery-${instance}-${++slotCount}`;
  const slots = signal(untracked(props.doc).pages.map(() => freshSlot()));
  /** The document `slots` follows; null while an arrangement waits for its save. */
  let slotsDoc: string | null = untracked(props.doc).id;
  /** A slot for a page an edit inserts, which grows in after `delay`. */
  const insertedSlot = (delay: number) => {
    const slot = freshSlot();
    if (!untracked(reduceMotion)) appearing.set(slot, delay);
    return slot;
  };
  /** Animates the frame changes of the next update as Electron's `settle` and `vanish` do. */
  const animateMoves = () => {
    if (untracked(reduceMotion)) return;
    LayoutAnimation.configureNext({
      duration: DURATION.settle,
      update: { type: 'bezier', bezier: GALLERY_BEZIER, duration: DURATION.settle },
      delete: {
        type: 'bezier',
        bezier: GALLERY_BEZIER,
        duration: DURATION.vanish,
        property: 'scaleXY',
      },
    });
  };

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
  const keys = computed(() => {
    const list = slots();
    const total = count();
    if (list.length === total) return list;
    return span(0, total - 1).map((index) => list[index] ?? `gallery-${instance}-extra-${index}`);
  });

  /** A switch of the document from outside an arrangement (undo or redo here or in the Edit
   * menu): tiles follow their pages as `lastMove` maps them, or start afresh. */
  effect(() => {
    const doc = props.doc();
    untracked(() => {
      if (doc.id === slotsDoc) return;
      const previous = slots();
      if (slotsDoc === null && previous.length === doc.pages.length) {
        slotsDoc = doc.id;
        return;
      }
      const move = lastMove();
      if (move && move.before === slotsDoc && move.after === doc.id) {
        animateMoves();
        slots.set(
          doc.pages.map((_, index) => {
            const position = move.from[index];
            return position === null || position === undefined || !previous[position]
              ? insertedSlot(0)
              : previous[position];
          }),
        );
      } else slots.set(doc.pages.map(() => freshSlot()));
      slotsDoc = doc.id;
    });
  });

  /** Opening: the current page flies from where the reader showed it to its tile. */
  let flown = false;
  effect(() => {
    if (viewport().width <= 0 || flown) return;
    flown = true;
    untracked(() => {
      const index = focused();
      const from = readerPageFrame(props.doc(), shown()[index]?.page ?? index);
      if (reduceMotion() || !from) return;
      flying.set(index);
      queueMicrotask(() => {
        const to = tileFrame(index);
        if (!to) return flying.set(null);
        void fly(index, from, to, DURATION.flight).finally(() => flying.set(null));
      });
    });
  });
  effect(() => {
    if (viewport().width <= 0) return;
    const timer = setTimeout(() => opening.set(false), slow(OPENING));
    cleanup(() => clearTimeout(timer));
  });
  const focused = () => Math.max(0, Math.min(focus(), count() - 1));
  const busy = () => editing() || held() !== null || leaving();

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

  const statusMotion = createMotion();
  const say = (message: string) => {
    if (!untracked(status) && !untracked(reduceMotion))
      void statusMotion.play({
        duration: DURATION.label,
        easing: GALLERY_BEZIER,
        keyframes: { opacity: [0, 1], translateY: [6, 0], scale: [0.96, 1] },
      });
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

  /** Where tile `index`'s page image is now, in the gallery's frame. */
  const tileFrame = (index: number): Frame | null => {
    const box = layout().frames[index];
    const row = layout().rows[box?.row ?? -1];
    if (!box || !row) return null;
    return {
      x: GALLERY_PADDING + (index - row.start) * layout().cell + box.x,
      y: rowTop(box.row) - scrollTop() + box.y,
      width: box.width,
      height: box.height,
    };
  };
  /** A rendered image of the page at the tile's resolution (a file lookup once rendered). */
  const flightImage = async (index: number) => {
    const page = shown()[index];
    const pixels =
      Math.ceil(((layout().frames[index]?.width ?? 150) * pixelRatio()) / RENDER_STEP) *
      RENDER_STEP;
    return (
      renderedPaths.get(renderKey(page.doc, page.page, pixels)) ??
      (await Pdf.renderPage(page.doc, page.page, pixels))
    );
  };
  /** Flies a copy of page `index` from `from` to `to`, as Electron's `flyPage`. */
  const fly = async (index: number, from: Frame, to: Frame, duration: number) => {
    const src = await flightImage(index).catch(() => null);
    if (!src) return;
    flight.set({ src, from, to, duration });
    await new Promise((resolve) => setTimeout(resolve, duration));
    flight.set(null);
  };

  /** Back to reading at page `index`: the other tiles ripple away while the page flies to where
   * the reader will show it, as Electron's `choose`. */
  const choose = async (index: number) => {
    if (busy()) return;
    const from = tileFrame(index);
    const go = () => {
      tab.scrollPosition = null;
      showPage(index);
      viewMode.set('pages');
    };
    if (untracked(reduceMotion) || !from) return go();
    batch(() => {
      flying.set(index);
      leaving.set(true);
    });
    await fly(index, from, landingFrame(untracked(props.doc), index), DURATION.flight);
    go();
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

  /** Saves the document `pages` makes, showing it at once from the current images: moved
   * pages slide over, inserted ones grow in, left-out ones shrink away. */
  const arrange = async (pages: SourcePage[], selection: number[]) => {
    if (busy()) return;
    const doc = untracked(props.doc);
    const previous = markedPages();
    const before = untracked(slots);
    const used = new Set<number>();
    const placed = new Set<string>();
    const next = pages.map((page) => {
      const source = `${page.doc}:${page.page}`;
      const repeat = placed.has(source);
      placed.add(source);
      if (page.doc === doc.id && !used.has(page.page) && before[page.page]) {
        used.add(page.page);
        return before[page.page];
      }
      return insertedSlot(repeat || page.doc === doc.id ? DURATION.repeat : 0);
    });
    const restore = () => {
      held.set(null);
      slots.set(before);
      slotsDoc = untracked(props.doc).id;
      mark(previous, previous[0]);
    };
    animateMoves();
    batch(() => {
      held.set(
        pages.map((page) => ({
          doc: page.doc,
          page: page.page,
          width: page.size.width,
          height: page.size.height,
        })),
      );
      slotsDoc = null;
      slots.set(next);
      mark(selection, selection[0]);
    });
    let outcome: EditOutcome | null = null;
    try {
      outcome = await editDocument(tab, doc, pages, previous, selection);
    } catch (error) {
      restore();
      say(String(error instanceof Error ? error.message : error));
      return;
    }
    if (!outcome) return restore();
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
    pulse.set({ pages: new Set(pages), tick: untracked(pulse).tick + 1 });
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

  const selectAll = () => marked.set(new Set(span(0, count() - 1)));

  galleryCommands.set({
    selectAll,
    copy,
    paste: () => void paste(),
    duplicate: () => void paste({ duplicate: true }),
    remove,
    canPaste: () => (pageClipboard()?.pages.length ?? 0) > 0,
    hasSelection: () => marked().size > 0,
  });
  cleanup(() => galleryCommands.set(null));

  effect(() =>
    keymap.bind(
      {
        'mod+a': selectAll,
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
    lifted,
    focused,
    opening,
    flying,
    leaving,
    appearing,
    pulse,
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
      popupGlassMenu(
        [
          { label: gt(several ? 'copyPages' : 'copyPage'), onSelect: copy },
          {
            label: gt(clipboard > 1 ? 'pastePages' : 'pastePage'),
            disabled: clipboard === 0,
            onSelect: () => void paste(),
          },
          {
            label: gt('duplicate'),
            onSelect: () => void paste({ duplicate: true }),
          },
          'separator',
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
          'separator',
          { label: gt('rotateRight'), onSelect: () => rotate(1) },
          { label: gt('rotateLeft'), onSelect: () => rotate(3) },
          'separator',
          {
            label: gt(several ? 'deletePages' : 'deletePage'),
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
      if (gap === null) return;
      const next = movePages(count(), value.pages, gap) ? gap : null;
      const current = untracked(caret);
      if (next === current) return;
      if (next !== null && current !== null && !untracked(reduceMotion))
        caretView?.animateLayout({
          type: 'bezier',
          bezier: GALLERY_BEZIER,
          duration: DURATION.caret,
        });
      caret.set(next);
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

  /** The insertion caret, in the gallery's frame: before the page at the gap, or after the
   * last page. */
  const caretFrame = computed(() => {
    const gap = caret();
    const frames = layout().frames;
    if (gap === null || !frames.length) return null;
    const at = frames[Math.min(gap, frames.length - 1)];
    const row = layout().rows[at.row];
    const column = Math.min(gap, frames.length - 1) - row.start + (gap >= frames.length ? 1 : 0);
    return {
      left: GALLERY_PADDING + column * layout().cell - 2,
      top: rowTop(at.row) - scrollTop(),
      height: row.imageHeight,
    };
  });

  return (
    <View
      testID="gallery"
      role="listbox"
      accessibilityLabel={gt('gallery')}
      class="flex-1"
      style={{ backgroundColor: fills.pageArea, ...rootMotion.style }}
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
          {(row) => <RowView row={row} slots={keys} state={state} />}
        </List>
      </If>
      <If when={caretFrame()}>
        {(frame) => (
          <View
            testID="gallery-caret"
            ref={(node) => (caretView = node)}
            class="absolute"
            style={{
              left: frame().left,
              top: frame().top,
              width: 4,
              height: frame().height,
              borderRadius: 2,
              backgroundColor: colors.accent,
              boxShadow: `0 0 0 3px ${galleryColors.accentSoft}`,
              pointerEvents: 'none',
            }}
          />
        )}
      </If>
      <If when={flight()}>{(current) => <FlyingPage flight={current} />}</If>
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
                ...glassStyle('palette'),
                paddingHorizontal: 16,
                paddingVertical: 8,
                ...statusMotion.style,
              }}
            >
              <Text style={{ color: overlayGlass.text, fontSize: 13, fontWeight: '500' }}>
                {text()}
              </Text>
            </View>
          </View>
        )}
      </If>
    </View>
  );
}
