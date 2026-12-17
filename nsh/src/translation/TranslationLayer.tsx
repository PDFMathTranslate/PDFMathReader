import { compactY } from './compaction';
import '../aids/decorators';
import {
  cleanup,
  Clipboard,
  computed,
  createMotion,
  effect,
  linkedSignal,
  type MotionSpec,
  signal,
  Text,
  untracked,
  View,
} from 'nsh';
import type { PressEvent, TextLayoutLine, ViewRef } from 'nsh';
import { translationFontFamily } from '../aids/fonts';
import { backendState, type LayoutParagraph } from '../backend';
import { pageColor, paperColor } from '../reader/PageView';
import { slow } from '../shell/motion';
import { targetLanguage } from '../languages';
import type { PageGeometry, PageLayerProps } from '../reader/types';
import { preferences } from '../settings/preferences';
import { createGlassMenu, GlassMenu } from '../ui-glass';
import { type CompareLane, laneJobSettings } from './compare';
import { decorateParagraph } from './decorators';
import { PageStatus } from './PageStatus';
import { ParagraphDetails } from './ParagraphDetails';
import { Halo } from './Halo';
import { registerOverflowing } from './paragraphWheel';
import { acquire, pageJob, release, retranslateParagraph, translationQueue } from './scheduler';
import {
  flippedParagraphs,
  hoveredParagraph,
  paragraphKey,
  selectedParagraph,
  setShownParagraph,
  showTranslations,
  toggleParagraph,
  type ParagraphDetail,
} from './state';
import { tr } from './strings';

const TEXT_COLOR = '#202024';
const LINE_HEIGHT = 1.2;
/** The smallest font a translation shrinks to, in PDF points. */
const MIN_FONT_PT = 8;
/** How much a font shrinks per step while a translation overflows its box. */
const FONT_STEP = 0.5;
const ALIGNMENTS = ['left', 'center', 'right', 'justify'] as const;

/** Electron's `clear-old-text`: the original text goes in 40 ms as the cover comes. */
const coverIn = (): MotionSpec => ({
  duration: slow(40),
  easing: 'easeOut',
  keyframes: { opacity: [0, 1] },
});

/** Electron's `glyph-rise` (`text.css`): the new text rises into its box from 115 % of a line
 * below, passes 7 % above and settles, fading in by 72 %, over 300 ms after 40 ms. */
function glyphRise(lineHeight: number): MotionSpec {
  return {
    duration: slow(300),
    delay: slow(40),
    easing: [0.2, 0.75, 0.25, 1.12],
    keyframes: [
      { offset: 0, opacity: 0, translateY: 1.15 * lineHeight },
      { offset: 0.72, opacity: 1, translateY: -0.07 * lineHeight },
      { offset: 1, opacity: 1, translateY: 0 },
    ],
  };
}

/** A paragraph still waiting for its translation (`.paragraph.pending`): the accent at 3%,
 * cleared under the pointer (`controls.css` `.paragraph:hover { background: transparent }`,
 * which also keeps the layered hover and pressed washes from showing; the `Halo` is the
 * hover). */
const PENDING_WASH = 'rgba(0,122,255,0.03)';

/** Whether paragraphs are buttons that switch between translation and original. */
export const comparisonMode = computed(() => preferences().interactionMode === 'comparison');

effect(() => {
  showTranslations();
  comparisonMode();
  untracked(() => {
    if (flippedParagraphs().size) flippedParagraphs.set(new Set());
    hoveredParagraph.set(null);
  });
});

const REVEALED_LIMIT = 5000;
/** Translations already revealed since translations were last shown: a page that scrolls back
 * into view draws them at once, a new translation or ⌘R reveals them again. */
const revealed = new Set<string>();

interface PlacedParagraph {
  paragraph: LayoutParagraph;
  translation: string;
  language: string;
}

function alignment(paragraph: LayoutParagraph): (typeof ALIGNMENTS)[number] {
  return ALIGNMENTS.find((value) => value === paragraph.textAlign) ?? 'left';
}

/** One translated paragraph drawn over its box, on an opaque cover that
 * hides the original text around it. The font shrinks in steps until the
 * translation fits the box. Its laid-out lines go to `setShownParagraph`,
 * so the annotation layer can select them. */
function TranslatedParagraph(props: {
  placed: () => PlacedParagraph;
  page: () => PageGeometry;
  menu: ReturnType<typeof createGlassMenu>;
  bodyFontSizePt: () => number | undefined;
  interactive: () => boolean;
  /** Drawn in Compare: its lines are not the reader's, so the annotation layer does not get
   * them. */
  compare: boolean;
}) {
  const scale = () => props.page().scale;
  const paragraph = () => props.placed().paragraph;
  const left = () => paragraph().x * scale();
  /** The paragraph's top as drawn (Optimize Paragraph Gaps moves it up by the cuts above it);
   * `fullTop` is on the whole page, the frame published line boxes use. */
  const top = () => compactY(props.page(), paragraph().y) * scale();
  const fullTop = () => paragraph().y * scale();
  const width = () => paragraph().width * scale();
  /** The cover and the text's clip as drawn on a cut page (view points): the box with its margin
   * mapped through the cuts, so blank rows Optimize Paragraph Gaps removes inside it do not hide
   * what moves up below. The text keeps the whole box for its layout. */
  const drawnCover = () => {
    const p = paragraph();
    const pad = Math.max(3, 0.28 * p.fontSize);
    const box = Math.max(p.height, p.fontSize * 1.1);
    const coverTop = compactY(props.page(), p.y - pad);
    const textBottom = compactY(props.page(), p.y + box);
    return {
      top: coverTop * scale(),
      height: (compactY(props.page(), p.y + box + pad) - coverTop) * scale(),
      text: (textBottom - compactY(props.page(), p.y)) * scale(),
    };
  };
  const height = () => Math.max(paragraph().height, paragraph().fontSize * 1.1) * scale();
  const margin = () => Math.max(3, 0.28 * paragraph().fontSize) * scale();
  const baseSize = () => paragraph().fontSize * scale();
  const minSize = () => Math.min(baseSize(), MIN_FONT_PT * scale());
  const fitKey = computed(() => `${props.placed().translation}\u0000${baseSize()}`);
  const fontSize = linkedSignal(() => {
    fitKey();
    return untracked(baseSize);
  });
  const shrinkToFit = (textHeight: number) => {
    laidOutHeight.set(textHeight);
    const size = fontSize();
    if (textHeight <= height() + 0.5 || size <= minSize()) return;
    const estimate = Math.floor((size * Math.sqrt(height() / textHeight)) / FONT_STEP) * FONT_STEP;
    fontSize.set(Math.max(minSize(), Math.min(size - FONT_STEP, estimate)));
  };
  /** The text's laid-out height, and how far it is scrolled up in its box when it still
   * overflows at the smallest font (Electron's `.paragraph-text { overflow: auto }`). */
  const laidOutHeight = signal(0);
  const textOffset = linkedSignal(() => {
    fitKey();
    return 0;
  });
  const overflow = () => Math.max(0, laidOutHeight() - drawnCover().text);
  const clip = signal<ViewRef | null>(null);
  const { docId, index } = untracked(props.page);
  const id = untracked(paragraph).id;
  const ref = { docId, index, id };
  const key = paragraphKey(ref);
  /** Whether it shows its translation: always in reading mode; in comparison mode unless its
   * click switched it to the original. */
  const translated = () => !props.interactive() || !flippedParagraphs().has(key);
  effect(() => {
    const view = clip();
    if (!view || !translated() || overflow() <= 0.5) return;
    return registerOverflowing({
      ref: view,
      size: () => ({ width: width(), height: drawnCover().text }),
      scroll: (deltaY) => {
        const from = untracked(textOffset);
        const to = Math.max(0, Math.min(untracked(overflow), from + deltaY));
        if (to !== from) textOffset.set(to);
        return deltaY - (to - from);
      },
    });
  });
  /** Whether the pointer is over it in comparison mode. */
  const hovered = () => {
    const over = hoveredParagraph();
    return props.interactive() && !!over && paragraphKey(over) === key;
  };
  const detail = (anchor?: { x: number; y: number }): ParagraphDetail => ({
    ...ref,
    original: paragraph().text,
    translation: props.placed().translation,
    language: props.placed().language,
    translated: untracked(translated),
    anchor,
  });
  const runs = computed(() =>
    decorateParagraph(props.placed().translation, {
      docId,
      page: index,
      paragraphId: id,
      original: paragraph().text,
      language: props.placed().language,
      translated: true,
      fontSize: fontSize(),
      fontSizePt: paragraph().fontSize,
      bodyFontSizePt: props.bodyFontSizePt(),
    }),
  );
  const node = signal<ViewRef | null>(null);
  const detailsOpen = computed(() => {
    const selected = selectedParagraph();
    return selected && paragraphKey(selected) === key ? selected : null;
  });
  const copy = (text: string) =>
    void Clipboard.writeText(text).catch((error: unknown) => console.warn(String(error)));
  const press = (event: PressEvent) => {
    if (event.clickCount > 1) return;
    if (event.modifiers.alt) selectedParagraph.set(detail(event.pagePosition));
    else toggleParagraph(ref);
  };
  const contextMenu = (at: { x: number; y: number }) =>
    props.menu.open(
      [
        {
          label: translated() ? tr('showOriginal') : tr('showTranslation'),
          testID: 'menu-toggle-paragraph',
          onSelect: () => toggleParagraph(ref),
        },
        {
          label: tr('copyTranslation'),
          testID: 'menu-copy-translation',
          onSelect: () => copy(props.placed().translation),
        },
        {
          label: tr('copyOriginal'),
          testID: 'menu-copy-original',
          onSelect: () => copy(paragraph().text),
        },
        'separator',
        {
          label: tr('details'),
          testID: 'menu-paragraph-details',
          onSelect: () => selectedParagraph.set(detail(at)),
        },
        {
          label: tr('retranslate'),
          testID: 'menu-retranslate',
          onSelect: () => void retranslateParagraph(ref).catch(() => undefined),
        },
      ],
      at,
    );
  cleanup(() => {
    if (untracked(hoveredParagraph) && paragraphKey(untracked(hoveredParagraph)!) === key)
      hoveredParagraph.set(null);
  });
  let laidOutLines: TextLayoutLine[] = [];
  const publish = (lines: TextLayoutLine[]) => {
    laidOutLines = lines;
    if (props.compare) return;
    const factor = scale();
    const offset = untracked(textOffset);
    const shown = lines.filter(
      (line) =>
        line.bounds.origin.y - offset < height() - 0.5 &&
        line.bounds.origin.y + line.bounds.size.height - offset > 0.5,
    );
    setShownParagraph(docId, index, id, {
      id,
      language: props.placed().language,
      text: props.placed().translation,
      cover: {
        x: (left() - margin()) / factor,
        y: (fullTop() - margin()) / factor,
        width: (width() + 2 * margin()) / factor,
        height: (height() + 2 * margin()) / factor,
      },
      lines: shown.map((line) => ({
        text: line.text,
        box: {
          x: (left() + line.bounds.origin.x) / factor,
          y: (fullTop() + line.bounds.origin.y - offset) / factor,
          width: line.bounds.size.width / factor,
          height: line.bounds.size.height / factor,
        },
      })),
      fontSize: fontSize() / factor,
      fontWeight: paragraph().bold ? 600 : 400,
    });
  };
  cleanup(() => {
    if (!props.compare) queueMicrotask(() => setShownParagraph(docId, index, id, null));
  });
  effect(() => {
    textOffset();
    if (laidOutLines.length) untracked(() => publish(laidOutLines));
  });
  const cover = createMotion();
  const rise = createMotion();
  effect(() => {
    const placed = props.placed();
    const key = `${docId}\u0000${index}\u0000${id}\u0000${placed.language}\u0000${placed.translation}`;
    if (revealed.has(key)) return;
    if (revealed.size >= REVEALED_LIMIT) revealed.clear();
    revealed.add(key);
    untracked(() => {
      void cover.play(coverIn());
      void rise.play(glyphRise(fontSize() * LINE_HEIGHT));
    });
  });
  return (
    <>
      <If when={props.interactive()}>
        <View
          testID={`paragraph-${index + 1}-${id}`}
          role="button"
          accessibilityLabel={translated() ? props.placed().translation : paragraph().text}
          accessibilityState={{ pressed: !translated() }}
          onPress={press}
          onContextMenu={(event) => contextMenu(event.pagePosition)}
          onMouseEnter={() => hoveredParagraph.set(detail())}
          onMouseLeave={() => {
            const hovered = untracked(hoveredParagraph);
            if (hovered && paragraphKey(hovered) === key) hoveredParagraph.set(null);
          }}
          style={{
            position: 'absolute',
            left: translated() ? left() - margin() : left(),
            top: translated() ? top() - margin() : top(),
            width: translated() ? width() + 2 * margin() : width(),
            height: translated() ? height() + 2 * margin() : drawnCover().text,
            cursor: 'pointer',
          }}
        />
      </If>
      <View
        ref={(value) => node.set(value)}
        style={{
          pointerEvents: 'none',
          position: 'absolute',
          left: left(),
          top: top(),
          width: Math.max(width(), 1),
          height: Math.max(height(), 1),
        }}
      />
      <If when={detailsOpen() && node()}>
        {(anchor) => <ParagraphDetails detail={() => detailsOpen()!} anchor={anchor} />}
      </If>
      <View
        style={{
          pointerEvents: 'none',
          display: translated() ? 'flex' : 'none',
          position: 'absolute',
          left: left() - margin(),
          top: drawnCover().top,
          width: width() + 2 * margin(),
          height: drawnCover().height,
          backgroundColor: paperColor(),
          ...cover.style,
        }}
      />
      <View
        testID={`translation-box-${paragraph().id}`}
        ref={(value) => clip.set(value)}
        style={{
          pointerEvents: 'none',
          position: 'absolute',
          left: left(),
          top: top(),
          width: width(),
          height: drawnCover().text,
          overflow: 'hidden',
          backgroundColor: paperColor(),
          opacity: cover.opacity,
          display: translated() ? 'flex' : 'none',
        }}
      >
        <Text
          testID={`translation-${paragraph().id}`}
          allowFontScaling={false}
          onLayout={(event) => shrinkToFit(event.bounds.size.height)}
          onTextLayout={(event) => publish(event.lines)}
          style={{
            position: 'absolute',
            left: 0,
            top: -textOffset(),
            flexShrink: 0,
            width: width(),
            fontSize: fontSize(),
            lineHeight: fontSize() * LINE_HEIGHT,
            fontWeight: paragraph().bold ? 600 : 400,
            fontFamily: translationFontFamily(),
            textAlign: alignment(paragraph()),
            color: pageColor(TEXT_COLOR),
            ...rise.style,
          }}
        >
          {runs().length === 1 && Object.keys(runs()[0]).length === 1
            ? runs()[0].text
            : runs().map((run) => (
                <Text
                  style={{
                    fontWeight: run.fontWeight,
                    fontStyle: run.fontStyle,
                    color: run.color,
                    backgroundColor: run.backgroundColor,
                    textDecorationLine: run.textDecorationLine,
                    textDecorationColor: run.textDecorationColor,
                    opacity: run.opacity,
                  }}
                >
                  {run.text}
                </Text>
              ))}
        </Text>
      </View>
      <If when={props.interactive()}>
        <Halo
          box={() => ({
            left: left(),
            top: top(),
            width: width(),
            height: translated() ? height() : drawnCover().text,
          })}
          shown={hovered}
        />
      </If>
    </>
  );
}

/** A paragraph without a translation yet, as comparison mode's buttons show it in Electron:
 * the halo under the pointer (a press does nothing until it has a translation), and a faint
 * wash while its page is being translated. */
function OriginalParagraph(props: {
  paragraph: () => LayoutParagraph;
  page: () => PageGeometry;
  pending: () => boolean;
}) {
  const scale = () => props.page().scale;
  const box = () => {
    const p = props.paragraph();
    const top = compactY(props.page(), p.y);
    const bottom = compactY(props.page(), p.y + Math.max(p.height, p.fontSize * 1.1));
    return { left: p.x * scale(), top: top * scale(), height: (bottom - top) * scale() };
  };
  const over = signal(false);
  return (
    <>
      <View
        testID={`original-paragraph-${props.page().index + 1}-${props.paragraph().id}`}
        accessibilityLabel={props.paragraph().text}
        onMouseEnter={() => over.set(true)}
        onMouseLeave={() => over.set(false)}
        style={{
          position: 'absolute',
          left: box().left,
          top: box().top,
          width: props.paragraph().width * scale(),
          height: box().height,
          backgroundColor: props.pending() && !over() ? pageColor(PENDING_WASH) : 'transparent',
          cursor: props.pending() ? 'progress' : 'pointer',
        }}
      />
      <Halo box={() => ({ ...box(), width: props.paragraph().width * scale() })} shown={over} />
    </>
  );
}

/** Translations drawn over the page's paragraphs, covering the original
 * text (the reader's default display: pdf_inspector boxes, reading mode).
 * Untranslated paragraphs show the page image as it is. In Compare, `lane`
 * names the side's kernel and service, and paragraphs are not interactive. */
export function TranslationLayer(props: PageLayerProps & { lane?: () => CompareLane | null }) {
  effect(() => {
    if (!showTranslations()) revealed.clear();
  });
  /** Paragraph buttons, hover and menus: comparison mode in the reader, never in Compare. */
  const interactive = () => comparisonMode() && !props.lane;
  const job = computed(() => {
    const lane = props.lane?.();
    if (props.lane && !lane) return null;
    if ((!lane && !showTranslations()) || backendState().status !== 'ready') return null;
    const page = props.page();
    return pageJob(
      page.docId,
      page.index,
      page.heightPt,
      targetLanguage(),
      lane ? laneJobSettings(lane) : undefined,
    );
  });
  effect(() => {
    const current = job();
    if (!current) return;
    acquire(current);
    return () => release(current);
  });
  const placed = computed<PlacedParagraph[]>(() => {
    const state = job()?.state();
    if (!state) return [];
    return state.paragraphs.flatMap((paragraph) => {
      const translation = state.translations[paragraph.id];
      return translation === undefined
        ? []
        : [{ paragraph, translation, language: job()!.language }];
    });
  });
  /** Comparison mode's paragraphs that have no translation yet, and whether the page is being
   * translated (their pending wash). */
  const originals = computed(() => {
    const state = job()?.state();
    if (!interactive() || !state) return [];
    return state.paragraphs.filter((paragraph) => state.translations[paragraph.id] === undefined);
  });
  const translating = () =>
    translationQueue().some(
      (entry) => entry.index === props.page().index && entry.status === 'translating',
    );
  const menu = createGlassMenu();
  const bodyFontSizePt = computed(() => {
    const weights = new Map<number, number>();
    for (const paragraph of job()?.state().paragraphs ?? []) {
      const size = Math.round(paragraph.fontSize * 2) / 2;
      weights.set(size, (weights.get(size) ?? 0) + paragraph.text.length * size * size);
    }
    let body: number | undefined;
    for (const [size, weight] of weights)
      if (body === undefined || weight > weights.get(body)!) body = size;
    return body;
  });
  return (
    <View
      testID={`translation-layer-${props.page().index + 1}`}
      style={{
        pointerEvents: interactive() ? 'box-none' : 'none',
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
      }}
    >
      <Each of={originals()} key={(paragraph) => paragraph.id}>
        {(paragraph) => (
          <OriginalParagraph paragraph={paragraph} page={props.page} pending={translating} />
        )}
      </Each>
      <Each of={placed()} key={(item) => item.paragraph.id}>
        {(item) => (
          <TranslatedParagraph
            placed={item}
            page={props.page}
            menu={menu}
            bodyFontSizePt={bodyFontSizePt}
            interactive={interactive}
            compare={!!props.lane}
          />
        )}
      </Each>
      <If when={job() && (!props.lane || job()!.engine === 'pdf_inspector')}>
        <PageStatus page={props.page} state={() => job()?.state()} />
      </If>
      <GlassMenu menu={menu} />
    </View>
  );
}
