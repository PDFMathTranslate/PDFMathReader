import { computed, effect, Image, pixelRatio, resource, untracked, View } from 'nsh';
import { Pdf } from 'pdf-native';
import { pageFilter } from '../reader/PageView';
import type { PageLayerProps } from '../reader/types';
import { currentDocument } from '../session';
import { keywordLine, topicWash } from './decorators';
import { emphasisBoxes, pageEmphasis } from './pageEmphasis';
import { bionicOptions, informationGroups, readingAids } from './preferences';
import { documentRanking, recordDocument } from './tfidf';
import { compactRect, compactY, keptBands } from '../translation/compaction';
import { renderRevision } from './watermark';

const RENDER_STEP = 256;

/** The reading aids on an original page (Electron's `ReadingTextLayer` emphasis and its
 * glyph-stroke render options): topic sentences washed with the accent, information keywords
 * underlined, and bionic and TF-IDF glyphs made bolder by an overlay image of the thickened ink.
 * It lies under the translation layers, so a translated paragraph's cover hides its marks, and
 * under a kernel's translated page. */
export function OriginalEmphasisLayer(props: PageLayerProps) {
  effect(() => {
    const doc = currentDocument();
    if (doc && doc.id === props.page().docId) untracked(() => recordDocument(doc));
  });
  const options = computed(() => {
    const aids = readingAids();
    return {
      topicSentences: aids.emphasizeTopicSentences,
      information: informationGroups(),
      bionic: aids.bionicReading === 'off' ? null : bionicOptions(),
      tfidf: aids.tfidfWeightingEnabled,
    };
  });
  const active = () => {
    const current = options();
    return current.topicSentences || !!current.information || !!current.bionic || current.tfidf;
  };
  const text = resource(
    () =>
      active()
        ? { id: props.page().docId, index: props.page().index, revision: renderRevision() }
        : null,
    (request) => Pdf.pageText(request.id, request.index),
  );
  const ranking = resource(
    () => {
      const doc = currentDocument();
      return options().tfidf && doc && doc.id === props.page().docId ? doc : null;
    },
    (doc) => documentRanking(doc).catch(() => new Map<string, number>()),
  );
  const marks = computed(() => {
    const page = text();
    if (!page || !active()) return null;
    const current = options();
    return pageEmphasis(page, {
      topicSentences: current.topicSentences,
      information: current.information,
      bionic: current.bionic,
      tfidf: current.tfidf ? (ranking() ?? null) : null,
    });
  });
  const scale = () => props.page().scale;
  const pixels = () =>
    Math.ceil((props.page().widthPt * scale() * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const overlay = resource(
    () => {
      const bold = marks()?.bold;
      if (!bold?.length) return null;
      const page = props.page();
      return {
        id: page.docId,
        index: page.index,
        pixels: pixels(),
        boxes: emphasisBoxes(bold, page.widthPt, page.heightPt),
        revision: renderRevision(),
      };
    },
    async (request) => ({
      pixels: request.pixels,
      src: await Pdf.renderGlyphEmphasis(request.id, request.index, request.pixels, request.boxes),
    }),
  );
  /** The overlay made for the current size only: one stretched from another zoom would blur
   * over the sharp page image. */
  const shownOverlay = () => {
    const made = overlay();
    return marks() && made && made.pixels === pixels() ? made.src : undefined;
  };
  /** The kept bands of the page while Optimize paragraph gaps cuts it, each placed where it
   * shows, as `PageView` draws the page image; `null` for an uncut page. */
  const bands = computed(() => {
    const page = props.page();
    if (!page.cuts?.length) return null;
    return keptBands(page.heightPt, page.cuts).map((band) => ({
      key: `${band.start}`,
      top: compactY(page, band.start) * page.scale,
      start: band.start * page.scale,
      height: (band.end - band.start) * page.scale,
    }));
  });
  /** A box in page points where it shows on a cut page. */
  const shown = (box: { y: number; height: number }) => compactRect(props.page(), box);
  return (
    <View
      testID={`aids-page-${props.page().index + 1}`}
      style={{ pointerEvents: 'none', position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
    >
      <If when={shownOverlay()}>
        {(src) => (
          <If
            when={bands()}
            else={
              <Image
                testID={`aids-bold-${props.page().index + 1}`}
                src={src()}
                fadeDuration={0}
                class="absolute inset-0"
                style={{
                  width: props.page().widthPt * scale(),
                  height: props.page().heightPt * scale(),
                  filter: pageFilter(),
                }}
              />
            }
          >
            {(list) => (
              <Each of={list()} key={(band) => band.key}>
                {(band) => (
                  <View
                    class="absolute"
                    style={{
                      left: 0,
                      top: band().top,
                      width: props.page().widthPt * scale(),
                      height: band().height,
                      overflow: 'hidden',
                    }}
                  >
                    <Image
                      testID={`aids-bold-${props.page().index + 1}`}
                      src={src()}
                      fadeDuration={0}
                      class="absolute"
                      style={{
                        left: 0,
                        top: -band().start,
                        width: props.page().widthPt * scale(),
                        height: props.page().heightPt * scale(),
                        filter: pageFilter(),
                      }}
                    />
                  </View>
                )}
              </Each>
            )}
          </If>
        )}
      </If>
      <Each of={marks()?.washes ?? []}>
        {(box) => (
          <View
            testID="aids-topic-wash"
            style={{
              position: 'absolute',
              left: box().x * scale(),
              top: shown(box()).y * scale(),
              width: box().width * scale(),
              height: shown(box()).height * scale(),
              backgroundColor: topicWash(),
            }}
          />
        )}
      </Each>
      <Each of={marks()?.underlines ?? []}>
        {(box) => (
          <View
            testID="aids-keyword-line"
            style={{
              position: 'absolute',
              left: box().x * scale(),
              top:
                compactY(props.page(), box().y + box().height) * scale() -
                Math.max(1, box().height * scale() * 0.08),
              width: box().width * scale(),
              height: Math.max(1, box().height * scale() * 0.08),
              borderRadius: 1,
              backgroundColor: keywordLine(),
            }}
          />
        )}
      </Each>
    </View>
  );
}
