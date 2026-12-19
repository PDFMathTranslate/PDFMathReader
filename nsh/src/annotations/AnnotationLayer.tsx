import {
  cleanup,
  computed,
  createAnimatedValue,
  effect,
  Image,
  keymap,
  OffscreenCanvas,
  resource,
  signal,
  untracked,
  View,
} from 'nsh';
import type { ContextMenuEvent, GestureResponderEvent, PressEvent, ViewRef } from 'nsh';
import { Clipboard } from 'nsh';
import { Pdf } from 'pdf-native';
import { pageColor } from '../reader/PageView';
import { preferences } from '../settings/preferences';
import type { PageGeometry, PageLayerProps } from '../reader/types';
import { compactRect, compactY, expandY } from '../translation/compaction';
import { dragNearEdge, notice } from '../session';
import { showToast } from '../shell/Toast';
import { openQuickGlossary } from '../translation/commands';
import { pageTranslation } from '../translation/scheduler';
import { type ParagraphDetail, selectedParagraph, shownParagraphs } from '../translation/state';
import { tr } from '../translation/strings';
import {
  createGlassMenu,
  GlassMenu,
  type GlassMenuEntry,
  glassStyle,
  POPOVER_MS,
  presence,
} from '../ui-glass';
import {
  confirmAnnotationDelete,
  copyEmail,
  detectEmails,
  detectLinks,
  discussWithAI,
  linkLabel,
  lookUp,
  openLink,
  paraphrasePrompt,
  searchInDocument,
  searchWeb,
  shareText,
  textActionLabel,
} from '../shell/text-actions';
import { CommentEditor, CommentReader } from './CommentPopovers';
import {
  caretAt,
  highlightShapes,
  hits,
  lineDistance,
  lineRange,
  MARKER_SIZE,
  markerPositions,
  maskText,
  prepare,
  rangeBoxes,
  selectedText,
  textRight,
  wipeTimings,
  wordRange,
  type Box,
  type PreparedText,
} from './geometry';
import {
  dragAnnotation,
  dropAnnotation,
  ERASE_MS,
  ERASE_NOTE_MS,
  eraseAnnotation,
  type Erasing,
  erasing,
  focusAnnotation,
  focusedAnnotation,
  holdAnnotation,
  holdingAnnotation,
  pressDelete,
  tether,
  tetherStyle,
} from './gesture';
import { HighlightToolbar } from './HighlightToolbar';
import { activateAnnotation } from './locate';
import bubble from './icons/bubble.svg';
import {
  annotations,
  annotationsVisible,
  commentEditor,
  commentReader,
  editedAnnotation,
  freshHighlights,
  loadAnnotations,
  selection,
  setSelectionReader,
  toolbar,
  type Annotation,
  type TextSelection,
} from './state';
import { overlayGlass } from '../shell/theme';
import { strings } from './strings';
import { blockAt, prepareTranslation, type TranslatedText } from './translated-text';

const SELECTION_COLOR = '#007aff';
const COMMENT_LINES = '#9b9b9b';
const CLICK_MS = 450;
const CLICK_SLOP = 5;
const DRAG_SLOP = 3;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u;
const MEASURE_CACHE_LIMIT = 8000;

let measureContext: { font: string; measureText(text: string): { width: number } } | null = null;
const measured = new Map<string, number>();

/** The width of `text` in `font` from the platform's text engine, with a
 * rough estimate where it cannot measure. */

/** Comparison mode: Electron hides highlights and comments and gives the page to the translated
 * paragraphs' buttons (`interactionMode === 'reading' && showAnnotations`). */
const comparing = () => preferences().interactionMode === 'comparison';

/** Whether highlights and comments are drawn and hit: the toolbar's eye is on, outside
 * comparison mode. */
const annotationsShown = () => annotationsVisible() && !comparing();

function measure(text: string, font: string): number {
  const key = `${font}\u0000${text}`;
  let width = measured.get(key);
  if (width !== undefined) return width;
  try {
    measureContext ??= new OffscreenCanvas(1, 1).getContext('2d');
    measureContext.font = font;
    width = measureContext.measureText(text).width;
  } catch {
    width = 0;
  }
  if (!(width > 0)) width = /^\s+$/u.test(text) ? 0.3 : CJK.test(text) ? 1 : 0.55;
  if (measured.size >= MEASURE_CACHE_LIMIT) measured.clear();
  measured.set(key, width);
  return width;
}

/** Copies `text` and shows what was copied in the toast, as Electron's `confirmCopy`. */
function copyWithToast(text: string): void {
  const preview = text.replace(/\s+/g, ' ').trim();
  if (!preview) return;
  void Clipboard.writeText(text).then(
    () => showToast(`${strings().browser.copied}\n${preview.slice(0, 160)}`),
    () => undefined,
  );
}

/** One annotation's line boxes, wiping in left to right when just made and out right to left, the
 * last line first, when just removed (`erased`); placed where the page's cuts (translation_flow's
 * paragraph gap compaction) leave its lines. A dragged one follows the pointer on its tether. A
 * comment's lines are gray, as Electron's `.annotation-comment-highlight`. */
function HighlightMark(props: {
  annotation: () => Annotation;
  scale: () => number;
  page: () => PageGeometry;
  erased?: Erasing;
}) {
  const { erased } = props;
  const fresh = !erased && freshHighlights.delete(props.annotation().id);
  const comment = () => props.annotation().kind === 'comment';
  const pull = () => {
    if (erased) return erased.tether;
    const current = tether();
    return current?.id === props.annotation().id ? current : null;
  };
  const shapes = () =>
    highlightShapes(
      props.annotation().rects.map((rect) => compactRect(props.page(), rect)),
      props.scale(),
    );
  const timings = wipeTimings(shapes().map((shape) => shape.width));
  const lineShare = props.annotation().comment.trim() ? 1 - ERASE_NOTE_MS / ERASE_MS : 1;
  return (
    <Each of={shapes()} key="index">
      {(shape, index) => {
        const offset = createAnimatedValue(fresh ? -shape().width : 0);
        if (fresh) {
          const timing = timings[index()] ?? { delay: 0, duration: 0 };
          void offset.timing(0, {
            duration: Math.max(timing.duration, 1),
            delay: timing.delay,
            easing: 'linear',
          });
        }
        if (erased) {
          const timing = timings[index()] ?? { delay: 0, duration: 0 };
          void offset.timing(-shape().width, {
            duration: Math.max(timing.duration * lineShare, 1),
            delay: (ERASE_MS - timing.delay - timing.duration) * lineShare,
            easing: 'linear',
          });
        }
        return (
          <View
            testID={erased ? 'highlight-erasing' : 'highlight'}
            style={{
              position: 'absolute',
              left: shape().x,
              top: shape().y,
              width: shape().width,
              height: shape().height,
              borderRadius: 6,
              overflow: 'hidden',
              pointerEvents: 'none',
              ...tetherStyle(pull(), shape()),
            }}
          >
            <View
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                right: 0,
                bottom: 0,
                backgroundColor: pageColor(comment() ? COMMENT_LINES : props.annotation().color),
                opacity: comment() ? 0.24 : 0.42,
                translate: [offset, 0],
              }}
            />
          </View>
        );
      }}
    </Each>
  );
}

/** A comment's marker on the margin rail, a round glass button as the Electron app's
 * `.annotation-note`; pressing it shows the comment (a highlight's in its toolbar), and it drags
 * as the lines do. */
function CommentMarker(props: {
  annotation: () => Annotation;
  at: () => { x: number; y: number };
}) {
  const box = () => ({ ...props.at(), width: MARKER_SIZE, height: MARKER_SIZE });
  /** Set while a removed annotation wipes away: the marker goes last. */
  const erased = () => erasing().find((entry) => entry.annotation.id === props.annotation().id);
  const pull = () => {
    const current = erased()?.tether ?? tether();
    return current?.id === props.annotation().id ? current : null;
  };
  let marker: ViewRef | undefined;
  let dragged = false;
  const reading = presence(
    () => (commentReader() === props.annotation().id ? props.annotation : null),
    POPOVER_MS,
  );
  return (
    <View
      ref={(node) => (marker = node)}
      testID="comment-marker"
      role="button"
      accessibilityLabel={strings().comment}
      onPress={() => {
        if (!dragged) activateAnnotation(props.annotation());
      }}
      onStartShouldSetResponder={() => true}
      onResponderGrant={(event) => {
        dragged = false;
        const at = untracked(props.at);
        holdAnnotation(
          untracked(props.annotation).id,
          { x: at.x + event.locationX, y: at.y + event.locationY },
          event.pageX,
          event.pageY,
        );
        return true;
      }}
      onResponderMove={(event) => dragAnnotation(event.pageX, event.pageY)}
      onResponderRelease={() => {
        dragged = !dropAnnotation();
        if (!dragged) activateAnnotation(untracked(props.annotation));
      }}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={() => dropAnnotation(true)}
      style={{
        position: 'absolute',
        left: props.at().x,
        top: props.at().y,
        width: MARKER_SIZE,
        height: MARKER_SIZE,
        ...glassStyle('marker'),
        alignItems: 'center',
        justifyContent: 'center',
        ...tetherStyle(pull(), box()),
        opacity: erased() ? 0 : 1,
        pointerEvents: erased() ? 'none' : 'auto',
        transitionProperty: 'opacity',
        transitionDuration: `${erased() ? ERASE_NOTE_MS : 0}ms`,
        transitionDelay: `${erased() ? ERASE_MS - ERASE_NOTE_MS : 0}ms`,
      }}
      hoverStyle={{ opacity: erased() ? 0 : 0.92 }}
    >
      <Image src={bubble} style={{ width: 18, height: 18, tintColor: overlayGlass.text }} />
      <If when={reading.value() && marker}>
        {(node) => (
          <CommentReader annotation={props.annotation} anchor={node} closing={reading.closing} />
        )}
      </If>
    </View>
  );
}

/** Text selection, highlights and comments over one page image, on the
 * page's own text and on the translated paragraphs drawn over it. */
export function AnnotationLayer(props: PageLayerProps) {
  const page = props.page;
  const docId = () => page().docId;
  const index = () => page().index;
  const scale = () => page().scale;

  effect(() => {
    const id = docId();
    queueMicrotask(() => void loadAnnotations(id));
  });

  const pageText = resource(
    () => ({ id: docId(), index: index() }),
    (request) => Pdf.pageText(request.id, request.index),
  );
  const prepared = computed<PreparedText | null>(() => {
    const text = pageText();
    return text ? prepare(text, page().widthPt, page().heightPt) : null;
  });
  const shown = computed(() => shownParagraphs(docId(), index())());
  const covers = computed<Box[]>(() => shown().map((paragraph) => paragraph.cover));
  /** The page's own text where no translation hides it. */
  const sourceText = computed<PreparedText | null>(() => {
    const text = prepared();
    return text ? maskText(text, covers()) : null;
  });
  const translatedText = computed<TranslatedText | null>(() =>
    shown().length ? prepareTranslation(shown(), page().widthPt, page().heightPt, measure) : null,
  );
  const textOf = (current: TextSelection | null): PreparedText | null =>
    current?.surface === 'translation' ? translatedText() : sourceText();

  const items = computed(() =>
    annotations().docId === docId()
      ? annotations().items.filter((item) => item.page === index())
      : [],
  );
  /** Highlights drawn now: one on a translation while its paragraph shows
   * that translation, one on the page's text while no translation hides it. */
  const onView = (list: Annotation[]) =>
    list.filter((item) => {
      if (item.origin === 'translation')
        return shown().some(
          (paragraph) => paragraph.id === item.blockId && paragraph.language === item.language,
        );
      const hidden = covers();
      return (
        !hidden.length ||
        !item.rects.every((rect) => hits(hidden, rect.x + rect.width / 2, rect.y + rect.height / 2))
      );
    });
  const drawn = computed(() => onView(items()));
  /** Removed annotations whose marks are wiping away here. */
  const erased = computed(() => {
    const here = erasing().filter(
      (entry) => entry.docId === docId() && entry.annotation.page === index(),
    );
    const shownHere = onView(here.map((entry) => entry.annotation));
    return here.filter((entry) => shownHere.includes(entry.annotation));
  });

  const ownSelection = () => {
    const current = selection();
    return current && current.docId === docId() && current.page === index() ? current : null;
  };
  const activeText = () => textOf(ownSelection());
  const selectionRange = (): [number, number] | null => {
    const current = ownSelection();
    if (!current || current.anchor === current.focus) return null;
    return [Math.min(current.anchor, current.focus), Math.max(current.anchor, current.focus)];
  };
  const selectionBoxes = computed<Box[]>(() => {
    const range = selectionRange();
    const text = activeText();
    return range && text ? rangeBoxes(text, range[0], range[1]) : [];
  });

  const ownToolbar = () => {
    const target = toolbar();
    return target && target.docId === docId() && target.page === index() ? target : null;
  };
  const editing = () => {
    const annotation = editedAnnotation();
    return annotation && annotation.page === index() && annotations().docId === docId()
      ? annotation
      : undefined;
  };
  const toolbarShown = presence(ownToolbar, POPOVER_MS);
  const editorShown = presence(editing, POPOVER_MS);
  const contextMenu = createGlassMenu();
  const anchorBox = (): Box | null => {
    const rects = toolbarShown.value()?.rects ?? editorShown.value()?.rects;
    if (!rects?.length) return null;
    const last = rects.reduce((lowest, rect) =>
      rect.y + rect.height > lowest.y + lowest.height ? rect : lowest,
    );
    return last;
  };
  const anchor = signal<ViewRef | null>(null);

  let lastScale = scale();
  effect(() => {
    const next = scale();
    if (next !== lastScale && untracked(ownToolbar)) queueMicrotask(() => toolbar.set(null));
    lastScale = next;
  });

  effect(() => {
    if (!selectionRange()) return;
    return keymap.bind('mod+c', copySelection, { when: 'notEditing' });
  });

  const textOfSelection = (): string => {
    const range = selectionRange();
    const text = activeText();
    return range && text ? selectedText(text, range[0], range[1]) : '';
  };
  effect(() => {
    if (ownSelection()) setSelectionReader(textOfSelection);
  });

  const copySelection = () => copyWithToast(textOfSelection());

  /** The focused annotation, when it is on this page: Delete twice removes it, and ⌘C copies its
   * text (or its comment) while no text is selected, as Electron's `key` and `copyFocused`. */
  const focused = () =>
    annotationsShown() ? items().find((item) => item.id === focusedAnnotation()) : undefined;
  effect(() => {
    if (!annotationsShown() || !items().length || editedAnnotation()) return;
    return keymap.bind({ backspace: pressDelete, delete: pressDelete }, { when: 'notEditing' });
  });
  effect(() => {
    const item = focused();
    if (!item || selectionRange() || editedAnnotation()) return;
    return keymap.bind('mod+c', () => copyWithToast((item.text || item.comment).trim()), {
      when: 'notEditing',
    });
  });

  const highlightAt = (x: number, y: number) =>
    [...drawn()].reverse().find((item) => hits(item.rects, x, y, 2));

  const openForSelection = () => {
    const range = selectionRange();
    const text = activeText();
    if (!range || !text) return;
    const rects = rangeBoxes(text, range[0], range[1]);
    const copy = selectedText(text, range[0], range[1]);
    if (!rects.length || !copy) return;
    const block =
      ownSelection()?.surface === 'translation'
        ? blockAt(text as TranslatedText, range[0])
        : undefined;
    toolbar.set({
      docId: docId(),
      page: index(),
      rects,
      text: copy,
      ...(block ? { translation: { blockId: block.id, language: block.language } } : {}),
    });
  };

  let press = { x: 0, y: 0, time: 0, count: 0 };
  let dragged = false;
  let unit: 'char' | 'word' | 'line' = 'char';
  let base: [number, number] = [0, 0];
  /** The selection before the last press, which a secondary click on it brings back: the
   * press that opens a context menu also goes through the responder. */
  let beforePress: TextSelection | null = null;

  const pointOf = (event: { locationX: number; locationY: number }) => ({
    x: event.locationX / scale(),
    y: expandY(page(), event.locationY / scale()),
  });

  const extend = (caret: number) => {
    const current = ownSelection();
    const text = textOf(current);
    if (!text || !current) return;
    if (unit === 'char') {
      selection.set({ ...current, focus: caret });
      return;
    }
    const range = unit === 'word' ? wordRange(text, caret) : lineRange(text, caret);
    if (caret < base[0]) selection.set({ ...current, anchor: base[1], focus: range[0] });
    else selection.set({ ...current, anchor: base[0], focus: Math.max(range[1], base[1]) });
  };

  /** The text a press at `point` starts in: a translated paragraph under it, or else the nearer
   * of the page's own visible text and the translations, so a drag begun between translated
   * paragraphs selects them rather than the hidden text around them. */
  const surfaceAt = (point: { x: number; y: number }): 'translation' | 'source' => {
    const translated = translatedText();
    if (!translated) return 'source';
    if (hits(covers(), point.x, point.y)) return 'translation';
    const source = sourceText();
    const toSource = source ? lineDistance(source, point.x, point.y) : Infinity;
    return lineDistance(translated, point.x, point.y) < toSource ? 'translation' : 'source';
  };

  const onGrant = (event: GestureResponderEvent) => {
    const now = Date.now();
    const near =
      Math.abs(event.locationX - press.x) <= CLICK_SLOP &&
      Math.abs(event.locationY - press.y) <= CLICK_SLOP;
    const count = near && now - press.time <= CLICK_MS ? Math.min(press.count + 1, 3) : 1;
    press = { x: event.locationX, y: event.locationY, time: now, count };
    beforePress = ownSelection();
    dragged = false;
    notice.set(null);
    const point = pointOf(event);
    const hit = annotationsShown() ? highlightAt(point.x, point.y) : undefined;
    if (hit && !event.modifiers?.shift) {
      holdAnnotation(hit.id, { x: event.locationX, y: event.locationY }, event.pageX, event.pageY);
      return true;
    }
    focusAnnotation(null);
    toolbar.set(null);
    commentReader.set(null);
    const surface = surfaceAt(point) === 'translation' ? ('translation' as const) : undefined;
    const text = surface ? translatedText() : sourceText();
    if (!text) return true;
    const caret = caretAt(text, point.x, point.y);
    const current = ownSelection();
    if (event.modifiers?.shift && current && current.surface === surface) {
      unit = 'char';
      selection.set({ ...current, focus: caret });
      dragged = true;
    } else if (count >= 2) {
      unit = count === 2 ? 'word' : 'line';
      base = count === 2 ? wordRange(text, caret) : lineRange(text, caret);
      selection.set({ docId: docId(), page: index(), anchor: base[0], focus: base[1], surface });
      dragged = true;
    } else {
      unit = 'char';
      selection.set({ docId: docId(), page: index(), anchor: caret, focus: caret, surface });
    }
    return true;
  };

  const onMove = (event: GestureResponderEvent) => {
    if (holdingAnnotation()) {
      dragAnnotation(event.pageX, event.pageY);
      return;
    }
    const text = activeText();
    if (!text) return;
    if (
      !dragged &&
      Math.abs(event.locationX - press.x) < DRAG_SLOP &&
      Math.abs(event.locationY - press.y) < DRAG_SLOP
    ) {
      return;
    }
    dragged = true;
    const point = pointOf(event);
    extend(caretAt(text, point.x, point.y));
    const pointer = { locationX: event.locationX, locationY: event.locationY };
    dragNearEdge(event.pageY, (deltaY) => {
      const current = activeText();
      pointer.locationY += deltaY;
      const moved = pointOf(pointer);
      if (current) extend(caretAt(current, moved.x, moved.y));
    });
  };

  const click = (point: { x: number; y: number }) => {
    const hit = annotationsShown() ? highlightAt(point.x, point.y) : undefined;
    selection.set(null);
    if (hit) activateAnnotation(hit);
    else toolbar.set(null);
  };

  const onPress = (event: PressEvent) => {
    if (dragged || event.clickCount > 1 || event.modifiers.shift) return;
    click({ x: event.position.x / scale(), y: expandY(page(), event.position.y / scale()) });
  };

  const onRelease = (event: GestureResponderEvent) => {
    dragNearEdge(null);
    if (holdingAnnotation() && !dropAnnotation()) {
      dragged = true;
      return;
    }
    if (!dragged) {
      click(pointOf(event));
      return;
    }
    if (selectionRange()) openForSelection();
    else selection.set(null);
  };

  const selectionUnder = (point: { x: number; y: number }) =>
    [ownSelection(), beforePress].find((current) => {
      const text = textOf(current);
      if (!current || !text || current.anchor === current.focus) return false;
      const from = Math.min(current.anchor, current.focus);
      const to = Math.max(current.anchor, current.focus);
      return hits(rangeBoxes(text, from, to), point.x, point.y, 2);
    }) ?? null;

  /** Electron's page annotation menu (`previewAnnotations:contextMenu`): Copy, Share, for a
   * highlight the searches and the glossary, the AI items, then Edit Comment… for a comment and
   * Delete. */
  const annotationMenu = (hit: Annotation, at: { x: number; y: number }): GlassMenuEntry[] => {
    const text = [hit.text, hit.comment].filter(Boolean).join('\n\n');
    return [
      {
        label: textActionLabel('copy'),
        testID: 'menu-copy',
        onSelect: () =>
          void Clipboard.writeText(text).then(
            () => showToast(strings().browser.copied, 3000),
            () => undefined,
          ),
      },
      {
        label: textActionLabel('share'),
        testID: 'menu-share',
        onSelect: () => shareText(text, at),
      },
      ...(hit.kind === 'highlight'
        ? ([
            {
              label: textActionLabel('searchInDocument'),
              testID: 'menu-search-document',
              onSelect: () => searchInDocument(hit.text),
            },
            {
              label: textActionLabel('addToGlossary'),
              testID: 'menu-add-to-glossary',
              onSelect: () => openQuickGlossary(hit.text),
            },
            {
              label: textActionLabel('searchOnGoogle'),
              testID: 'menu-search-google',
              onSelect: () => searchWeb('google', hit.text),
            },
            {
              label: textActionLabel('searchOnScholar'),
              testID: 'menu-search-scholar',
              onSelect: () => searchWeb('scholar', hit.text),
            },
          ] as GlassMenuEntry[])
        : []),
      {
        label: textActionLabel('aiChat'),
        testID: 'menu-ai-chat',
        onSelect: () => void discussWithAI(text, at),
      },
      {
        label: textActionLabel('paraphrase'),
        testID: 'menu-paraphrase',
        onSelect: () => void discussWithAI(paraphrasePrompt(hit.text, hit.comment), at),
      },
      'separator',
      ...(hit.kind === 'comment'
        ? ([
            {
              label: textActionLabel('editComment'),
              testID: 'menu-edit-comment',
              onSelect: () => commentEditor.set(hit.id),
            },
          ] as GlassMenuEntry[])
        : []),
      {
        label: textActionLabel('delete'),
        testID: 'menu-delete',
        onSelect: () =>
          void confirmAnnotationDelete(hit.kind).then((confirmed) => {
            if (confirmed) eraseAnnotation(hit.id);
          }),
      },
    ];
  };

  /** Electron's selected-text menu (`window-controller.mjs`, reading mode): links and e-mail
   * addresses found in it, Copy, Select All, the glossary, Search in Document, the AI items,
   * Look Up Selection and the web searches. */
  const selectionMenu = (text: string, at: { x: number; y: number }): GlassMenuEntry[] => {
    const links = detectLinks(text);
    const emails = detectEmails(text);
    const open = textActionLabel('openLink');
    const copyLabel = textActionLabel('copyEmail');
    return [
      ...links.map((url) => ({
        label: links.length === 1 ? open : `${open}: ${linkLabel(url)}`,
        onSelect: () => openLink(url),
      })),
      ...emails.map((email) => ({
        label: emails.length === 1 ? copyLabel : `${copyLabel}: ${email}`,
        onSelect: () => copyEmail(email),
      })),
      ...(links.length || emails.length ? (['separator'] as GlassMenuEntry[]) : []),
      { label: textActionLabel('copy'), testID: 'menu-copy', onSelect: copySelection },
      { label: textActionLabel('selectAll'), testID: 'menu-select-all', onSelect: selectAllText },
      'separator',
      {
        label: textActionLabel('addToGlossary'),
        testID: 'menu-add-to-glossary',
        onSelect: () => openQuickGlossary(text),
      },
      {
        label: textActionLabel('searchInDocument'),
        testID: 'menu-search-document',
        onSelect: () => searchInDocument(text),
      },
      {
        label: textActionLabel('paraphrase'),
        testID: 'menu-paraphrase',
        onSelect: () => void discussWithAI(paraphrasePrompt(text), at),
      },
      {
        label: textActionLabel('aiChat'),
        testID: 'menu-ai-chat',
        onSelect: () => void discussWithAI(text, at),
      },
      'separator',
      {
        label: textActionLabel('lookUp'),
        testID: 'menu-look-up',
        onSelect: () => lookUp(text, at),
      },
      'separator',
      {
        label: textActionLabel('searchOnGoogle'),
        testID: 'menu-search-google',
        onSelect: () => searchWeb('google', text),
      },
      {
        label: textActionLabel('searchOnScholar'),
        testID: 'menu-search-scholar',
        onSelect: () => searchWeb('scholar', text),
      },
    ];
  };

  /** Select All in the selected-text menu: all the text of the surface the selection is on. */
  const selectAllText = () => {
    const current = ownSelection();
    const text = activeText();
    if (!current || !text) return;
    selection.set({ ...current, anchor: 0, focus: text.text.length });
    openForSelection();
  };

  const onContextMenu = (event: ContextMenuEvent) => {
    const point = {
      x: event.position.x / scale(),
      y: expandY(page(), event.position.y / scale()),
    };
    const hit = annotationsShown() ? highlightAt(point.x, point.y) : undefined;
    const at = event.pagePosition;
    if (hit) {
      toolbar.set(null);
      contextMenu.open(annotationMenu(hit, at), at);
    } else if (selectionUnder(point) && preferences().interactionMode === 'reading') {
      selection.set(selectionUnder(point));
      toolbar.set(null);
      contextMenu.open(selectionMenu(textOfSelection(), at), at);
    } else {
      const paragraph = paragraphAt(point);
      if (!paragraph) return;
      toolbar.set(null);
      contextMenu.open(
        [
          {
            label: tr('details'),
            testID: 'menu-paragraph-details',
            onSelect: () => selectedParagraph.set(paragraph),
          },
        ],
        event.pagePosition,
      );
    }
  };

  /** The translated paragraph drawn at `point` in reading mode, with its original text, for
   * Electron's Paragraph Details… item; `null` elsewhere. */
  const paragraphAt = (point: { x: number; y: number }): ParagraphDetail | null => {
    if (preferences().interactionMode !== 'reading') return null;
    const paragraph = shown().find(({ cover }) => hits([cover], point.x, point.y, 0));
    if (!paragraph) return null;
    const ref = { docId: docId(), index: index() };
    const original = pageTranslation(ref)?.paragraphs.find((entry) => entry.id === paragraph.id);
    return {
      ...ref,
      id: paragraph.id,
      original: original?.text ?? '',
      translation: paragraph.text,
      language: paragraph.language,
      translated: true,
    };
  };

  const commented = computed(() =>
    [...items(), ...erased().map((entry) => entry.annotation)].filter(
      (item) => item.comment.trim() && item.rects.length,
    ),
  );
  const markers = computed(() =>
    markerPositions(
      commented().map(
        (item) => compactY(page(), Math.min(...item.rects.map((rect) => rect.y))) * scale(),
      ),
      0,
      page().widthPt * scale(),
      compactY(page(), page().heightPt) * scale(),
    ),
  );
  /** The comment rail's left edge, right of the page's text. */
  const railX = computed(() => {
    const text = prepared();
    const right = (text && textRight(text)) ?? page().widthPt - 40;
    return Math.max(0, Math.min(right * scale() + 8, page().widthPt * scale() - MARKER_SIZE));
  });

  return (
    <View
      testID={`annotations-${index() + 1}`}
      class="absolute inset-0"
      style={{ pointerEvents: 'box-none' }}
    >
      <If when={annotationsShown()}>
        <View class="absolute inset-0" style={{ pointerEvents: 'none' }}>
          <Each of={drawn()} key={(item) => `${item.id}:${item.color}`}>
            {(item) => <HighlightMark annotation={item} scale={scale} page={page} />}
          </Each>
          <Each of={erased()} key={(entry) => entry.annotation.id}>
            {(entry) => (
              <HighlightMark
                annotation={() => entry().annotation}
                scale={scale}
                page={page}
                erased={entry()}
              />
            )}
          </Each>
        </View>
      </If>
      <View class="absolute inset-0" style={{ opacity: 0.28, pointerEvents: 'none' }}>
        <Each of={selectionBoxes().map((box) => compactRect(page(), box))} key="index">
          {(box) => (
            <View
              testID="selection-rect"
              style={{
                position: 'absolute',
                left: box().x * scale(),
                top: box().y * scale(),
                width: box().width * scale(),
                height: box().height * scale(),
                backgroundColor: pageColor(SELECTION_COLOR),
              }}
            />
          )}
        </Each>
      </View>
      <View
        testID={`text-surface-${index() + 1}`}
        class="absolute inset-0"
        style={{ pointerEvents: comparing() ? 'none' : 'auto' }}
        onPress={onPress}
        onStartShouldSetResponder={() => true}
        onResponderGrant={onGrant}
        onResponderMove={onMove}
        onResponderRelease={onRelease}
        onResponderTerminationRequest={() => false}
        onResponderTerminate={() => {
          dragNearEdge(null);
          dropAnnotation(true);
        }}
        onContextMenu={onContextMenu}
      />
      <If when={anchorBox() && compactRect(page(), anchorBox()!)}>
        {(box) => {
          cleanup(() => anchor.set(null));
          return (
            <View
              ref={(node) => anchor.set(node)}
              style={{
                position: 'absolute',
                left: box().x * scale(),
                top: box().y * scale(),
                width: Math.max(box().width * scale(), 1),
                height: Math.max(box().height * scale(), 1),
                pointerEvents: 'none',
              }}
            />
          );
        }}
      </If>
      <If when={toolbarShown.value() ? anchor() : null}>
        {(node) => (
          <HighlightToolbar
            target={() => toolbarShown.value()!}
            anchor={node}
            closing={toolbarShown.closing}
          />
        )}
      </If>
      <If when={editorShown.value() ? anchor() : null}>
        {(node) => (
          <CommentEditor
            annotation={() => editorShown.value()!}
            anchor={node}
            closing={editorShown.closing}
          />
        )}
      </If>
      <GlassMenu menu={contextMenu} />
      <If when={annotationsShown()}>
        <Each of={commented()} key={(item) => item.id}>
          {(item, position) => (
            <CommentMarker
              annotation={item}
              at={() => ({ x: railX(), y: markers()[position()]?.y ?? 0 })}
            />
          )}
        </Each>
      </If>
    </View>
  );
}
