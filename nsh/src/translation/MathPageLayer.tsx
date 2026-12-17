import { computed, effect, Image, pixelRatio, resource, View } from 'nsh';
import { Pdf } from 'pdf-native';
import { backendState } from '../backend';
import { targetLanguage } from '../languages';
import type { PageLayerProps } from '../reader/types';
import { colors } from '../shell/theme';
import { type CompareLane, laneJobSettings } from './compare';
import { activeEngine } from './engines';
import { acquire, pageJob, release } from './scheduler';
import { showTranslations } from './state';

const RENDER_STEP = 256;

/** The page as the Fast or Precise kernel typeset it, drawn over the
 * original: Electron's reader draws the kernel's one-page PDF in place of
 * the page while translations show. While the kernel works, a thin bar at
 * the top of the page fills with its progress. With `pdf_inspector` it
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
  const image = resource(
    () => {
      const id = translated();
      return id ? { id, pixels: pixels() } : null;
    },
    (request) => Pdf.renderPage(request.id, 0, request.pixels),
  );
  const progress = () => job()?.state().progress;
  return (
    <View
      style={{ pointerEvents: 'none', position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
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
      <If when={progress() !== undefined}>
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
