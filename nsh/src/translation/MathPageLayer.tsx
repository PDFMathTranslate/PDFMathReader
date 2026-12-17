import {
  cleanup,
  computed,
  effect,
  Image,
  pixelRatio,
  resource,
  signal,
  untracked,
  View,
} from 'nsh';
import { Pdf } from 'pdf-native';
import { backendState, type MathParagraph } from '../backend';
import { targetLanguage } from '../languages';
import type { PageLayerProps } from '../reader/types';
import { preferences } from '../settings/preferences';
import { colors } from '../shell/theme';
import { type CompareLane, laneJobSettings } from './compare';
import { activeEngine } from './engines';
import { Halo } from './Halo';
import { acquire, pageJob, release } from './scheduler';
import { flippedParagraphs, hoveredMathBlock, showTranslations } from './state';
import { createRefocus } from './refocus';

const RENDER_STEP = 256;

/** A kernel block's switch target (Electron's `mathBox`): the union of where its text is on the
 * original page and on the translated one, in page points. */
function blockBox(block: MathParagraph) {
  const a = block.sourceBox;
  const c = block.translatedBox ?? a;
  const x = Math.min(a.x, c.x);
  const y = Math.min(a.y, c.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, c.x + c.width) - x,
    height: Math.max(a.y + a.height, c.y + c.height) - y,
  };
}

/** One kernel block in comparison mode (Electron's `.paragraph.math` button): the halo under
 * the pointer, and a click that shows the original page in its box (`MathRegion`) or the
 * translation again. */
function MathBlock(props: {
  block: () => MathParagraph;
  scale: () => number;
  flipKey: () => string;
  original: () => string | null;
  translatedImage: () => string | null;
  pageSize: () => { width: number; height: number };
}) {
  const over = signal(false);
  const refocus = createRefocus();
  cleanup(() => {
    refocus.stop();
    if (untracked(hoveredMathBlock)?.key === untracked(props.flipKey)) hoveredMathBlock.set(null);
  });
  const box = () => {
    const b = blockBox(props.block());
    const s = props.scale();
    return { left: b.x * s, top: b.y * s, width: b.width * s, height: b.height * s };
  };
  const flipped = () => flippedParagraphs().has(props.flipKey());
  const toggle = () => {
    flippedParagraphs.update((set) => {
      const next = new Set(set);
      if (!next.delete(props.flipKey())) next.add(props.flipKey());
      return next;
    });
    refocus.play();
  };
  /** The page the block shows now, which the refocus brings into focus over it. */
  const shown = () => (flipped() ? props.original() : props.translatedImage());
  const pageImage = (src: string, testID?: string, style: Record<string, unknown> = {}) => (
    <Image
      testID={testID}
      src={src}
      style={{
        pointerEvents: 'none',
        position: 'absolute',
        left: -box().left,
        top: -box().top,
        width: props.pageSize().width,
        height: props.pageSize().height,
        ...style,
      }}
    />
  );
  return (
    <>
      <View
        testID={`math-block-${props.block().id}`}
        role="button"
        accessibilityLabel={flipped() ? props.block().text : (props.block().translation ?? '')}
        accessibilityState={{ pressed: flipped() }}
        onPress={(event) => {
          if (event.clickCount <= 1) toggle();
        }}
        onMouseEnter={() => {
          over.set(true);
          const block = props.block();
          hoveredMathBlock.set({
            key: props.flipKey(),
            text: block.text,
            translation: block.translation ?? '',
          });
        }}
        onMouseLeave={() => {
          over.set(false);
          if (untracked(hoveredMathBlock)?.key === props.flipKey()) hoveredMathBlock.set(null);
        }}
        style={{
          position: 'absolute',
          left: box().left,
          top: box().top,
          width: box().width,
          height: box().height,
          overflow: 'hidden',
          backgroundColor: flipped() ? '#ffffff' : 'transparent',
          cursor: 'pointer',
        }}
      >
        <If when={flipped() && props.original()}>
          {(src) => pageImage(src() as string, `math-block-original-${props.block().id}`)}
        </If>
        <If when={refocus.active() && shown()}>
          {(src) =>
            pageImage(src() as string, `math-block-refocus-${props.block().id}`, {
              backgroundColor: '#ffffff',
              ...refocus.style(),
            })
          }
        </If>
      </View>
      <Halo box={box} shown={over} />
    </>
  );
}

/** The nine numbers per translated paragraph `Pdf.coverTranslatedPage` takes: the original's
 * box, the translation's (zeros without one) and the font size. Paragraphs whose translation is
 * their text are left out, as Electron's `coverRects` does. */
export function coverNumbers(paragraphs: readonly MathParagraph[]): number[] {
  return paragraphs.flatMap((block) => {
    if (!block.translation || block.translation === block.text) return [];
    const to = block.translatedBox;
    return [
      block.sourceBox.x,
      block.sourceBox.y,
      block.sourceBox.width,
      block.sourceBox.height,
      to?.x ?? 0,
      to?.y ?? 0,
      to?.width ?? 0,
      to?.height ?? 0,
      block.fontSize ?? 0,
    ];
  });
}

/** The page as the Fast or Precise kernel typeset it, drawn over the
 * original: Electron's reader draws the kernel's one-page PDF in place of
 * the page while translations show. In Compare, while the kernel works, a thin bar at the top
 * of the page fills with its progress; the reader shows `PageStatus`'s bar, as Electron's
 * `PageTranslationStatus` serves every kernel. With `pdf_inspector` it
 * draws nothing (`TranslationLayer` covers paragraphs instead). In Compare, `lane` names the
 * side's kernel and service instead of the reader's. */
export function MathPageLayer(props: PageLayerProps & { lane?: () => CompareLane | null }) {
  const job = computed(() => {
    const lane = props.lane?.();
    if (props.lane && !lane) return null;
    if ((!lane && !showTranslations()) || backendState().status !== 'ready') return null;
    if ((lane?.engine ?? activeEngine()) === 'pdf_inspector') return null;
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
  const width = () => props.page().widthPt * props.page().scale;
  const height = () => props.page().heightPt * props.page().scale;
  const pixels = () => Math.ceil((width() * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const translated = computed(() => job()?.state().math?.docId ?? null);
  /** Settings › Show translations over the original (Electron's `translation-cover.mjs`): the
   * translated page with the paper colour laid under each translated paragraph whose original is
   * part of a scan; the page itself while it is off or the copy is being made. */
  const coverBoxes = computed(() => {
    if (!preferences().coverOriginalText || !translated()) return null;
    const boxes = coverNumbers(job()?.state().math?.paragraphs ?? []);
    return boxes.length ? boxes : null;
  });
  const covered = resource(
    () => {
      const id = translated();
      const boxes = coverBoxes();
      return id && boxes ? { id, boxes } : null;
    },
    (request) => Pdf.coverTranslatedPage(request.id, request.boxes),
  );
  const shownPage = () => (coverBoxes() ? (covered() ?? null) : translated());
  const image = resource(
    () => {
      const id = shownPage();
      return id ? { id, pixels: pixels() } : null;
    },
    (request) => Pdf.renderPage(request.id, 0, request.pixels),
  );
  const progress = () => job()?.state().progress;
  /** Comparison mode in the reader: the kernel's blocks are buttons (Electron leaves out those
   * whose translation is their text). */
  const blocks = computed(() => {
    if (props.lane || preferences().interactionMode !== 'comparison' || !translated()) return [];
    return (job()?.state().math?.paragraphs ?? []).filter(
      (block) => block.translation && block.translation !== block.text,
    );
  });
  const flipKey = (block: MathParagraph) =>
    `math:${props.page().docId}:${props.page().index}:${block.id}`;
  const anyFlipped = computed(() =>
    blocks().some((block) => flippedParagraphs().has(flipKey(block))),
  );
  /** The original page, rendered only while a block shows it. */
  const original = resource(
    () =>
      anyFlipped() ? { id: props.page().docId, index: props.page().index, pixels: pixels() } : null,
    (request) => Pdf.renderPage(request.id, request.index, request.pixels),
  );
  return (
    <View
      style={{
        pointerEvents: blocks().length ? 'box-none' : 'none',
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
      }}
    >
      <If when={translated() && image()}>
        {(src) => (
          <View
            testID={`math-page-${props.page().index + 1}`}
            class="absolute inset-0"
            style={{ backgroundColor: '#ffffff' }}
          >
            <Image src={src() as string} style={{ width: width(), height: height() }} />
          </View>
        )}
      </If>
      <Each of={blocks()} key={(block) => block.id}>
        {(block) => (
          <MathBlock
            block={block}
            scale={() => props.page().scale}
            flipKey={() => flipKey(block())}
            original={() => (original() as string | undefined) ?? null}
            translatedImage={() => (image() as string | undefined) ?? null}
            pageSize={() => ({ width: width(), height: height() })}
          />
        )}
      </Each>
      <If when={props.lane && progress() !== undefined}>
        <View
          testID={`math-progress-${props.page().index + 1}`}
          class="absolute left-0 top-0"
          style={{
            height: 3,
            width: Math.max(0.04, progress() ?? 0) * width(),
            backgroundColor: colors.accent,
          }}
        />
      </If>
    </View>
  );
}
