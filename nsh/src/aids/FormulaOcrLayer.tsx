import { Clipboard, cleanup, colorScheme, computed, Image, signal, Text, View } from 'nsh';
import { Pdf } from 'pdf-native';
import { backendState, errorMessage } from '../backend';
import { targetLanguage } from '../languages';
import type { PageLayerProps } from '../reader/types';
import { symbols } from '../shell/symbols';
import { colors } from '../shell/theme';
import { compactRect } from '../translation/compaction';
import { activeEngine } from '../translation/engines';
import { pageJob } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import {
  type FormulaRegion,
  formulaRegions,
  type LabelledParagraph,
  recognizeFormula,
} from './formulaOcr';
import { readingAids } from './preferences';
import { at } from './strings';

/** Where a region's pixels come from: a library document's page. */
export interface RegionSource {
  id: string;
  index: number;
}

/** Electron's `--surface`, light and dark. */
const surface = (alpha = 1) =>
  colorScheme() === 'dark' ? `rgba(44,44,46,${alpha})` : `rgba(245,245,245,${alpha})`;

type Outcome = { latex: string; copied: boolean } | { error: string } | null;

/** One formula region (Electron's `FormulaOcrRegion`): hovering outlines it and shows a
 * magnifier button; pressing it crops the region to a PNG, recognizes it with the local model,
 * copies the LaTeX and shows it under the formula with a Copy button. */
export function FormulaRegionView(props: {
  region: () => FormulaRegion;
  scale: () => number;
  source: () => RegionSource;
  /** Where a box of the page shows (Optimize paragraph gaps cuts bands out of pages); the
   * crop still reads the whole page's coordinates. */
  place?: (box: { x: number; y: number; width: number; height: number }) => {
    y: number;
    height: number;
  };
}) {
  const busy = signal(false);
  const hovered = signal(false);
  const outcome = signal<Outcome>(null);
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const box = () => props.region().box;
  const copy = async (latex: string) => {
    const result = await Clipboard.writeText(latex).catch(() => null);
    outcome.set({ latex, copied: !!result });
  };
  const recognize = async () => {
    if (busy()) return;
    busy.set(true);
    outcome.set(null);
    try {
      const { id, index } = props.source();
      const { x, y, width, height } = box();
      const png = await Pdf.renderRegionPng(id, index, x, y, width, height);
      const latex = await recognizeFormula(png, controller.signal);
      if (!controller.signal.aborted) await copy(latex);
    } catch (error) {
      if (!controller.signal.aborted) outcome.set({ error: errorMessage(error) });
    } finally {
      busy.set(false);
    }
  };
  const shown = () => hovered() || busy();
  const placed = () => (props.place ? props.place(box()) : box());
  return (
    <View
      testID={`formula-region-${props.region().id}`}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      style={{
        position: 'absolute',
        left: box().x * props.scale(),
        top: placed().y * props.scale(),
        width: box().width * props.scale(),
        height: Math.max(16, placed().height * props.scale()),
      }}
    >
      <View
        style={{
          pointerEvents: 'none',
          position: 'absolute',
          left: -5,
          top: -5,
          right: -5,
          bottom: -5,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: shown() ? 'rgba(136,136,136,0.2)' : 'transparent',
          backgroundColor: shown() ? surface(0.2) : 'transparent',
        }}
      />
      <View
        testID={`formula-ocr-${props.region().id}`}
        role="button"
        accessibilityLabel={at(busy() ? 'formulaOcrRecognizing' : 'formulaOcrRecognize')}
        accessibilityState={{ busy: busy(), disabled: busy() }}
        disabled={busy()}
        onPress={() => void recognize()}
        class="items-center justify-center"
        style={{
          position: 'absolute',
          right: -2,
          top: -2,
          width: 28,
          height: 28,
          borderRadius: 7,
          borderWidth: 1,
          borderColor: 'rgba(136,136,136,0.2)',
          backgroundColor: surface(0.85),
          opacity: shown() ? 1 : 0,
        }}
      >
        <If
          when={busy()}
          else={
            <Image
              src={symbols.magnifyingglass}
              style={{ width: 14, height: 14, tintColor: colors.text }}
            />
          }
        >
          <Text style={{ fontSize: 11, color: colors.secondary }}>…</Text>
        </If>
      </View>
      <If when={outcome()}>
        {(result) => (
          <View
            testID={`formula-result-${props.region().id}`}
            style={{
              position: 'absolute',
              left: 0,
              top: Math.max(16, placed().height * props.scale()) + 8,
              maxWidth: Math.max(260, box().width * props.scale()),
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: 'rgba(136,136,136,0.2)',
              backgroundColor: surface(),
              boxShadow: '0 3px 12px rgba(0,0,0,0.13)',
            }}
          >
            <If
              when={'latex' in result() ? (result() as { latex: string }) : null}
              else={
                <Text style={{ fontSize: 12, color: '#ff3b30' }}>
                  {'error' in result() ? (result() as { error: string }).error : ''}
                </Text>
              }
            >
              {(found) => (
                <>
                  <Text
                    testID="formula-latex"
                    style={{
                      userSelect: 'text',
                      fontSize: 12,
                      fontFamily: 'ui-monospace',
                      color: colors.text,
                    }}
                  >
                    {found().latex}
                  </Text>
                  <View class="flex-row items-center" style={{ gap: 10 }}>
                    <Text
                      testID="formula-copy"
                      role="button"
                      onPress={() => void copy(found().latex)}
                      style={{ fontSize: 12, color: colors.accent }}
                    >
                      {at('formulaOcrCopy')}
                    </Text>
                    <If when={(result() as { copied: boolean }).copied}>
                      <Text style={{ fontSize: 12, color: colors.secondary }}>
                        {at('formulaOcrCopied')}
                      </Text>
                    </If>
                    <Text
                      role="button"
                      onPress={() => outcome.set(null)}
                      style={{ fontSize: 12, color: colors.secondary }}
                    >
                      ×
                    </Text>
                  </View>
                </>
              )}
            </If>
          </View>
        )}
      </If>
    </View>
  );
}

/** Formula OCR over a page a Fast or Precise kernel laid out: a region over each paragraph its
 * layout model calls a formula, on the translated page while translations show, else on the
 * original (Settings › Experimental › Enable formula OCR). It reads the page's kernel job
 * without starting it. */
export function FormulaOcrLayer(props: PageLayerProps) {
  const math = computed(() => {
    if (!readingAids().formulaOcrEnabled || backendState().status !== 'ready') return null;
    if (activeEngine() === 'pdf_inspector') return null;
    const page = props.page();
    return pageJob(page.docId, page.index, page.heightPt, targetLanguage()).state().math ?? null;
  });
  const regions = computed(() => {
    const current = math();
    if (!current) return [];
    return formulaRegions(
      current.paragraphs as unknown as LabelledParagraph[],
      showTranslations() && !!current.docId,
    );
  });
  return (
    <View
      style={{
        pointerEvents: 'box-none',
        position: 'absolute',
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
      }}
    >
      <Each of={regions()} key={(region) => `${region.id}:${region.translated}`}>
        {(region) => (
          <FormulaRegionView
            region={region}
            scale={() => props.page().scale}
            place={(box) => compactRect(props.page(), box)}
            source={() =>
              region().translated && math()
                ? { id: math()!.docId, index: 0 }
                : { id: props.page().docId, index: props.page().index }
            }
          />
        )}
      </Each>
    </View>
  );
}
