import {
  cleanup,
  computed,
  createMotion,
  effect,
  linkedSignal,
  type MotionSpec,
  Text,
  untracked,
  View,
} from 'nsh';
import type { TextLayoutLine } from 'nsh';
import { backendState, type LayoutParagraph } from '../backend';
import { pageColor, paperColor } from '../reader/PageView';
import { slow } from '../shell/motion';
import { targetLanguage } from '../languages';
import type { PageGeometry, PageLayerProps } from '../reader/types';
import { acquire, pageJob, release } from './scheduler';
import { setShownParagraph, showTranslations } from './state';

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
function TranslatedParagraph(props: { placed: () => PlacedParagraph; page: () => PageGeometry }) {
  const scale = () => props.page().scale;
  const paragraph = () => props.placed().paragraph;
  const left = () => paragraph().x * scale();
  const top = () => paragraph().y * scale();
  const width = () => paragraph().width * scale();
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
    const size = fontSize();
    if (textHeight <= height() + 0.5 || size <= minSize()) return;
    const estimate = Math.floor((size * Math.sqrt(height() / textHeight)) / FONT_STEP) * FONT_STEP;
    fontSize.set(Math.max(minSize(), Math.min(size - FONT_STEP, estimate)));
  };
  const { docId, index } = untracked(props.page);
  const id = untracked(paragraph).id;
  const publish = (lines: TextLayoutLine[]) => {
    const factor = scale();
    const shown = lines.filter((line) => line.bounds.origin.y < height() - 0.5);
    setShownParagraph(docId, index, id, {
      id,
      language: props.placed().language,
      text: props.placed().translation,
      cover: {
        x: (left() - margin()) / factor,
        y: (top() - margin()) / factor,
        width: (width() + 2 * margin()) / factor,
        height: (height() + 2 * margin()) / factor,
      },
      lines: shown.map((line) => ({
        text: line.text,
        box: {
          x: (left() + line.bounds.origin.x) / factor,
          y: (top() + line.bounds.origin.y) / factor,
          width: line.bounds.size.width / factor,
          height: line.bounds.size.height / factor,
        },
      })),
      fontSize: fontSize() / factor,
      fontWeight: paragraph().bold ? 600 : 400,
    });
  };
  cleanup(() => queueMicrotask(() => setShownParagraph(docId, index, id, null)));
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
      <View
        style={{
          pointerEvents: 'none',
          position: 'absolute',
          left: left() - margin(),
          top: top() - margin(),
          width: width() + 2 * margin(),
          height: height() + 2 * margin(),
          backgroundColor: paperColor(),
          ...cover.style,
        }}
      />
      <View
        style={{
          pointerEvents: 'none',
          position: 'absolute',
          left: left(),
          top: top(),
          width: width(),
          height: height(),
          overflow: 'hidden',
          backgroundColor: paperColor(),
          opacity: cover.opacity,
        }}
      >
        <Text
          testID={`translation-${paragraph().id}`}
          allowFontScaling={false}
          onLayout={(event) => shrinkToFit(event.bounds.size.height)}
          onTextLayout={(event) => publish(event.lines)}
          style={{
            width: width(),
            fontSize: fontSize(),
            lineHeight: fontSize() * LINE_HEIGHT,
            fontWeight: paragraph().bold ? 600 : 400,
            textAlign: alignment(paragraph()),
            color: pageColor(TEXT_COLOR),
            ...rise.style,
          }}
        >
          {props.placed().translation}
        </Text>
      </View>
    </>
  );
}

/** Translations drawn over the page's paragraphs, covering the original
 * text (the reader's default display: pdf_inspector boxes, reading mode).
 * Untranslated paragraphs show the page image as it is. */
export function TranslationLayer(props: PageLayerProps) {
  effect(() => {
    if (!showTranslations()) revealed.clear();
  });
  const job = computed(() => {
    if (!showTranslations() || backendState().status !== 'ready') return null;
    const page = props.page();
    return pageJob(page.docId, page.index, page.heightPt, targetLanguage());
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
  return (
    <View
      style={{ pointerEvents: 'none', position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
    >
      <Each of={placed()} key={(item) => item.paragraph.id}>
        {(item) => <TranslatedParagraph placed={item} page={props.page} />}
      </Each>
    </View>
  );
}
