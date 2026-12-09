<script setup>
import { computed, inject, watch, nextTick, onMounted, onBeforeUnmount, shallowRef } from 'vue';
import ReadingAnnotations from '../annotations/ReadingAnnotations.vue';
import ReadingLinks from './ReadingLinks.vue';
import { quickLinkBox } from './quick-links.mjs';
import ReadingTextLayer from './ReadingTextLayer.vue';
import TopicSentenceText from '../translation/TopicSentenceText.vue';
import TextReveal from '../../ui/motion/TextReveal.vue';
import { mapCompactRect } from './paragraph-compaction.mjs';
import { revealPDF } from '../../ui/motion/text-reveal.mjs';
import MathRegion from './MathRegion.vue';
import FormulaOcrRegion from './FormulaOcrRegion.vue';
import { formulaRegions } from './formula-regions.mjs';
import {
  annotationLineRects,
  highlightLineRect,
  annotationRailX,
} from '../annotations/annotation-display.mjs';
import PageTranslationStatus from '../translation/PageTranslationStatus.vue';
import { paragraphDisplayText } from '../../../shared/translation/spacing.mjs';
import { topicParagraphBoxes } from '../translation/topic-sentences.mjs';
import { cropIsActive, normalizeCrop } from '../../../shared/reader/crop-geometry.mjs';
import { t } from '../../i18n/index.mjs';
const props = defineProps({
  page: Object,
  crop: { type: Object, default: () => ({ x: 0, y: 0 }) },
  frame: Object,
  zoom: Number,
  translations: Boolean,
  outlined: Boolean,
  engine: String,
  foreground: Boolean,
  registerHost: Function,
  registerCanvas: Function,
  nativeSource: Function,
  mathSource: Function,
  searchBoxes: Array,
  quickLinks: Array,
  interactionMode: String,
  emphasizeTopicSentences: Boolean,
  emphasizeInformation: Boolean,
  informationCategories: Object,
  pdfDocument: Object,
  sourceDocument: Object,
  pdfPageNumber: Number,
  annotations: Array,
  selectedAnnotation: String,
  showAnnotations: { type: Boolean, default: true },
});
// Ultra fast renders HTML translations, so its font preference applies here.
const translationFont = inject('translationFont', null);
const customFont = computed(() =>
  props.engine === 'pdf_inspector' ? translationFont?.value || '' : '',
);
const cropGeometry = computed(() => normalizeCrop(props.crop));
function mapAnnotation(a, inverse = false) {
  const cuts = props.page.paragraphCompaction;
  if (!cuts || a.page !== props.page.number) return a;
  return {
    ...a,
    rects: a.rects.map((r) => mapCompactRect(r, cuts, inverse)),
    sourceRect: mapCompactRect(a.sourceRect, cuts, inverse),
    translationRect: mapCompactRect(a.translationRect, cuts, inverse),
  };
}
const displayAnnotations = computed(() => (props.annotations || []).map((a) => mapAnnotation(a)));
function saveDisplayAnnotations(list) {
  emit(
    'annotations',
    list.map((a) => mapAnnotation(a, true)),
  );
}
const displaySearchBoxes = computed(() =>
  (props.searchBoxes || []).map((r) =>
    props.page.paragraphCompaction ? mapCompactRect(r, props.page.paragraphCompaction) : r,
  ),
);
const commentRail = shallowRef(null);
const linkRail = computed(() => {
  if (props.interactionMode === 'reading' && props.showAnnotations && commentRail.value !== null)
    return commentRail.value;
  const right = Math.max(
    0,
    ...props.page.blocks.map((block) => {
      const box = quickLinkBox(block, props.translations);
      return box ? box.x + box.width : 0;
    }),
  );
  return annotationRailX(props.page.width, right, props.zoom, cropGeometry.value);
});
function quickLinkStyle(button, index) {
  const box =
    quickLinkBox(
      props.page.blocks.find((b) => b.id === button.anchor.blockId),
      props.translations,
    ) || button.anchor.box;
  const stacked = props.quickLinks
    .slice(0, index)
    .filter(
      (b) => b.anchor.blockId === button.anchor.blockId && b.anchor.box.y === button.anchor.box.y,
    ).length;
  return {
    left: linkRail.value * props.zoom + 'px',
    top: box.y * props.zoom + stacked * 38 + 'px',
  };
}
const p = computed(() => props.page),
  // The visible ratio changes on every scroll frame; render only on show/hide.
  shown = computed(() => !!props.page.visible),
  emit = defineEmits([
    'toggle',
    'retry',
    'hover',
    'annotations',
    'notice',
    'search-document',
    'navigate',
    'quick-link',
  ]);
// Unchanged math content needs no switch target; upstream can merge remote table/header runs.
const blocks = computed(() => p.value.blocks.filter((b) => !b.math || b.text !== b.translation));
const searchHighlightBoxes = computed(() => {
  const rects = annotationLineRects(displaySearchBoxes.value);
  return rects.map((rect) => highlightLineRect(rect, rects, p.value, props.zoom));
});
const paragraphBoxes = computed(() =>
  topicParagraphBoxes(p.value.blocks, !!(props.translations && p.value.mathDocument)),
);
function emphasizeTopic(block) {
  return (
    props.emphasizeTopicSentences &&
    paragraphBoxes.value.find((box) => box.id === block.id)?.eligible !== false
  );
}
const recognizedFormulaRegions = computed(() =>
  formulaRegions(p.value.blocks, props.translations && !!p.value.mathDocument),
);
const readingBlocks = computed(() =>
  p.value.blocks.filter((b) => !b.math && b.translation && b.translated),
);
const obscuredBoxes = computed(() =>
  readingBlocks.value.map((b) => ({
    x: b.x,
    y: b.y,
    width: b.width,
    height: Math.max(b.height, b.fontSize * 1.1),
  })),
);
// The annotation layer needs a mounted page host on its first render, too.
const host = shallowRef(null);
const hostRef = (el) => {
  host.value = el;
  props.registerHost(props.page.number, el);
};
onMounted(() => props.registerCanvas(props.page.number, host.value.querySelector('canvas')));
let refocusController;
watch(
  () => [props.zoom, props.foreground, props.page.visible],
  () => refocusController?.abort(),
);
watch(
  () => props.translations,
  async (translated) => {
    refocusController?.abort();
    // PDF-backed results animate after their new canvas frame is presented.
    if (
      props.page.mathDocument ||
      props.interactionMode !== 'reading' ||
      !props.foreground ||
      !props.page.visible
    )
      return;
    const controller = new AbortController();
    refocusController = controller;
    await nextTick();
    const blocks = props.page.blocks.filter((b) => !b.math && b.translation);
    if (!host.value || (translated && blocks.length)) return;
    try {
      const source = blocks.length
        ? props.nativeSource(props.page.number, blocks[0])
        : {
            canvas: host.value.querySelector('canvas'),
            page: props.pdfDocument?.getPage(props.pdfPageNumber || props.page.number),
            scale: props.zoom,
          };
      if (!source.page) return;
      await revealPDF({
        ...source,
        page: await source.page,
        host: host.value,
        origin: { x: 0, y: 0 },
        signal: controller.signal,
        boxes: blocks.map((b) => ({
          x: b.x * props.zoom,
          y: b.y * props.zoom,
          width: b.width * props.zoom,
          height: Math.max(b.height, b.fontSize * 1.1) * props.zoom,
        })),
      });
    } catch {}
  },
);
onBeforeUnmount(() => {
  refocusController?.abort();
  emit('hover', null);
  props.registerCanvas(props.page.number, null);
});
function blockStyle(b) {
  const s = props.zoom;
  if (b.math) {
    const box = mathBox(b);
    return {
      left: box.x * s + 'px',
      top: box.y * s + 'px',
      width: box.width * s + 'px',
      height: box.height * s + 'px',
      fontSize: b.fontSize * s + 'px',
    };
  }
  return {
    '--paragraph-align': b.textAlign || 'left',
    '--cover-padding': Math.max(3, b.fontSize * 0.28) * s + 'px',
    ...(customFont.value ? { '--translation-font': customFont.value } : {}),
    left: b.x * s + 'px',
    top: b.y * s + 'px',
    width: b.width * s + 'px',
    height: Math.max(b.height, b.fontSize * 1.1) * s + 'px',
    fontSize: b.fontSize * s + 'px',
    fontWeight: b.bold ? 600 : 400,
  };
}
function mathBox(b) {
  const a = b.sourceBox,
    c = b.translatedBox;
  return {
    x: Math.min(a.x, c.x),
    y: Math.min(a.y, c.y),
    width: Math.max(a.x + a.width, c.x + c.width) - Math.min(a.x, c.x),
    height: Math.max(a.y + a.height, c.y + c.height) - Math.min(a.y, c.y),
  };
}
async function click(b, event) {
  if (event.detail > 1) return;
  refocusController?.abort();
  emit('toggle', b);
  // Returning from a cropped PDF override exposes the base canvas again.
  if (!b.math || b.translated !== props.translations || !props.foreground || !props.page.visible)
    return;
  const controller = new AbortController();
  refocusController = controller;
  await nextTick();
  const box = mathBox(b),
    scale = props.zoom;
  try {
    await revealPDF({
      canvas: host.value?.querySelector('canvas'),
      page: await props.mathSource(props.page.number, props.translations),
      scale,
      host: host.value,
      signal: controller.signal,
      boxes: [
        {
          x: box.x * scale,
          y: box.y * scale,
          width: box.width * scale,
          height: box.height * scale,
        },
      ],
    });
  } catch {}
}
function fit(el, b) {
  if (b.math) return;
  if (!el || !b.translation) return;
  nextTick(() => {
    let size = b.fontSize * props.zoom;
    const min = Math.min(size, 8 * props.zoom);
    el.style.fontSize = size + 'px';
    const content = el.querySelector('.paragraph-text') || el;
    while (content.scrollHeight > el.clientHeight + 1 && size > min) {
      size -= 0.5;
      el.style.fontSize = size + 'px';
    }
  });
}
</script>
<template>
  <div
    class="page-wrap"
    dir="ltr"
    :class="{ cropped: cropIsActive(cropGeometry) }"
    :style="{
      left: frame.x + 'px',
      top: frame.y + 'px',
      width: frame.width + 'px',
      height: frame.height + 'px',
      overflow: cropIsActive(cropGeometry) ? 'clip' : undefined,
      justifyItems: 'start',
    }"
  >
    <div
      class="page"
      :data-page="p.number"
      :ref="hostRef"
      :style="{
        '--page-zoom': zoom,
        width: p.width * zoom + 'px',
        height: p.height * zoom + 'px',
        left: -p.width * cropGeometry.left * zoom + 'px',
        top: -p.height * cropGeometry.top * zoom + 'px',
      }"
    >
      <canvas width="0" height="0"></canvas>
      <div
        v-for="(box, index) in searchHighlightBoxes"
        :key="index"
        class="search-highlight"
        :style="{
          left: box.x * zoom + 'px',
          top: box.y * zoom + 'px',
          width: box.width * zoom + 'px',
          height: box.height * zoom + 'px',
        }"
        aria-hidden="true"
      ></div>
      <ReadingTextLayer
        v-if="interactionMode === 'reading' || emphasizeTopicSentences || emphasizeInformation"
        :selectable="interactionMode === 'reading'"
        :emphasize-topic-sentences="emphasizeTopicSentences"
        :emphasize-information="emphasizeInformation"
        :information-categories="informationCategories"
        :paragraph-boxes="paragraphBoxes"
        :document="pdfDocument"
        :page-number="pdfPageNumber"
        :zoom="zoom"
        :active="foreground && shown"
        :obscured-boxes="obscuredBoxes"
      /><ReadingLinks
        v-if="interactionMode === 'reading' && !translations"
        :document="sourceDocument"
        :page-number="p.number"
        :cuts="p.paragraphCompaction"
        :zoom="zoom"
        :active="foreground && shown"
        @navigate="emit('navigate', $event)"
      />
      <template v-if="interactionMode === 'reading' && foreground && shown">
        <FormulaOcrRegion
          v-for="region in recognizedFormulaRegions"
          :key="
            [
              region.id,
              region.translated,
              region.box.x,
              region.box.y,
              region.box.width,
              region.box.height,
              p.mathDocument?.fingerprints?.[0],
            ].join(':')
          "
          :box="region.box"
          :zoom="zoom"
          :source="() => mathSource(p.number, region.translated)"
        />
      </template>
      <div v-if="interactionMode === 'reading'" class="reading-paragraphs">
        <div
          v-for="b in readingBlocks"
          :key="b.id"
          :ref="(el) => fit(el, b)"
          class="reading-paragraph"
          :class="{ 'custom-font': !!customFont }"
          :data-block-id="b.id"
          :data-paragraph-group-id="b.paragraphGroupId"
          :data-paragraph-index="b.paragraphIndex"
          :data-paragraph-text="b.paragraphText"
          :style="blockStyle(b)"
        >
          <TextReveal
            :text="b.translation"
            :topic-context="b.paragraphDisplayTranslation"
            :topic-offset="b.paragraphDisplayOffset || 0"
            :scale="zoom"
            :emphasize-topic-sentences="emphasizeTopic(b)"
            :emphasize-information="emphasizeInformation"
            :information-categories="informationCategories"
          />
        </div>
      </div>
      <template v-else
        ><button
          v-for="b in blocks"
          :key="b.id"
          :ref="(el) => fit(el, b)"
          class="paragraph"
          :data-translation-changed="b.math ? b.text !== b.translation : undefined"
          :data-paragraph-group-id="b.paragraphGroupId"
          :data-paragraph-index="b.paragraphIndex"
          :class="{
            math: b.math,
            translated: !b.math && b.translation && (b.translated || b.revealing),
            revealing: b.revealing,
            outlined: outlined,
            pending: b.status === 'translating',
            'custom-font': !b.math && !!customFont,
          }"
          :style="blockStyle(b)"
          :aria-label="
            b.math
              ? t('reader.toggleParagraph', { text: b.translated ? b.translation : b.text })
              : b.translation
                ? t('reader.toggleParagraph', { text: b.translated ? b.translation : b.text })
                : b.text
          "
          @pointerenter="emit('hover', b)"
          @pointerleave="emit('hover', null)"
          @click="click(b, $event)"
        >
          <MathRegion
            v-if="b.math && b.translated !== translations"
            :source="() => mathSource(p.number, b.translated)"
            :box="mathBox(b)"
            :zoom="zoom"
            :active="foreground && shown"
          /><TextReveal
            :emphasize-topic-sentences="emphasizeTopic(b)"
            :topic-context="b.translated ? b.paragraphDisplayTranslation : b.paragraphSourceText"
            :topic-offset="(b.translated ? b.paragraphDisplayOffset : b.paragraphSourceOffset) || 0"
            :emphasize-information="emphasizeInformation"
            :information-categories="informationCategories"
            v-if="!b.math && b.translation"
            :text="b.translated ? b.translation : b.text"
            :original="!b.translated"
            :scale="zoom"
            :native-source="() => nativeSource(p.number, b)"
            @active="b.revealing = $event"
          /><span v-else class="sr-only">{{ b.text }}</span>
        </button></template
      ><Transition name="annotation-visibility" appear
        ><div
          v-if="interactionMode === 'reading' && host && showAnnotations"
          class="annotation-visibility"
        >
          <ReadingAnnotations
            :host="() => host"
            :page="p"
            :crop="cropGeometry"
            :zoom="zoom"
            :annotations="displayAnnotations"
            :quick-links="quickLinks"
            :selected-annotation="selectedAnnotation"
            :translated="translations"
            @rail="commentRail = $event"
            @change="saveDisplayAnnotations"
            @notice="emit('notice', $event)"
            @search-document="emit('search-document', $event)"
          /></div
      ></Transition>
      <div class="quick-link-layer">
        <button
          v-for="(button, index) in quickLinks"
          :key="button.id"
          class="paragraph-quick-link"
          :data-link-side="button.side"
          :aria-label="
            t(
              button.side === 'origin'
                ? 'reader.returnToSearchResult'
                : 'reader.returnToOriginalParagraph',
            )
          "
          :title="
            t(
              button.side === 'origin'
                ? 'reader.returnToSearchResult'
                : 'reader.returnToOriginalParagraph',
            )
          "
          :style="quickLinkStyle(button, index)"
          @click.stop="emit('quick-link', button)"
        >
          <span
            class="system-icon"
            aria-hidden="true"
            data-symbol="link"
            style="--symbol: url('/symbols/link.png')"
          ></span>
        </button>
      </div>
    </div>
    <!-- Status UI belongs to the visible crop frame, not the offset PDF coordinates. --><PageTranslationStatus
      :page="p"
      :engine="engine"
      @retry="emit('retry', p)"
    />
  </div>
</template>

<style>
/* Blend at the outer stacking context so highlights multiply the page ink. */
.annotation-visibility {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 7;
  mix-blend-mode: multiply;
}
.annotation-visibility-enter-active,
.annotation-visibility-leave-active {
  transition: opacity 0.2s ease;
}
.annotation-visibility-enter-from,
.annotation-visibility-leave-to {
  opacity: 0;
}
.annotation-visibility-leave-active .annotation-mark {
  pointer-events: none;
}
@media (prefers-reduced-motion: reduce) {
  .annotation-visibility-enter-active,
  .annotation-visibility-leave-active {
    transition: none;
  }
}
</style>
