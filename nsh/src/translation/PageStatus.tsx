import { computed, createMotion, effect, Text, untracked, View } from 'nsh';
import { reducedMotion as reduceMotion } from '../shell/motion';
import { chrome, colors } from '../shell/theme';
import { glassStyle } from '../ui-glass';
import type { PageGeometry } from '../reader/types';
import { retryPage, translationQueue } from './scheduler';
import type { PageTranslation } from './scheduler';
import { tr } from './strings';

/** Electron's `PageTranslationStatus.vue` for one page: a 4-point bar along the page's top
 * while it waits (a short faint fill) or translates (filled to the share of its paragraphs that
 * came back), and a card at the bottom right when it failed, with Retry, or was skipped. */
export function PageStatus(props: {
  page: () => PageGeometry;
  state: () => PageTranslation | undefined;
}) {
  const queued = computed(() =>
    translationQueue().find((entry) => entry.index === props.page().index),
  );
  const pending = () => queued()?.status === 'queued' || queued()?.status === 'translating';
  const width = () => props.page().widthPt * props.page().scale;
  const failed = () => queued()?.status === 'failed';
  const failedDetail = () => props.state()?.error ?? null;
  const skipped = () => props.state()?.skipped;
  const indeterminate = () => queued()?.status === 'translating' && !!queued()?.indeterminate;
  /** The fill: 12% while queued, else the share done; an indeterminate one is 35%, sliding. */
  const fraction = () => (queued()?.status === 'queued' ? 0.12 : (queued()?.fraction ?? 0));
  const fill = () => (queued()?.cacheReading ? colors.secondary : colors.accent);
  /** Electron's `page-translation-progress` keyframes: the 35% fill slides from just off the
   * left edge to past the right one (-100% to 386% of itself) every 1.6 s; with reduced motion
   * it rests at 90%. */
  const slide = createMotion();
  effect(() => {
    const sliding = pending() && indeterminate();
    const bar = 0.35 * width();
    const still = reduceMotion();
    untracked(() => {
      slide.reset();
      if (!sliding) return;
      if (still)
        void slide.play({ duration: 1, keyframes: { translateX: [0.9 * bar, 0.9 * bar] } });
      else
        void slide.play({
          duration: 1600,
          easing: 'easeInOut',
          iterations: 'infinite',
          keyframes: { translateX: [-bar, 3.86 * bar] },
        });
    });
  });
  return (
    <>
      <If when={pending()}>
        <View
          testID={`page-progress-${queued()?.cacheReading ? 'cache' : 'live'}-${props.page().index + 1}`}
          style={{ pointerEvents: 'none', position: 'absolute', width: 1, height: 1 }}
        />
        <View
          testID={`page-progress-${props.page().index + 1}`}
          role="progressbar"
          accessibilityLabel={tr('translationProgress')}
          accessibilityValue={{
            min: 0,
            max: 100,
            now: Math.round((queued()?.fraction ?? 0) * 100),
          }}
          style={{
            pointerEvents: 'none',
            position: 'absolute',
            left: 0,
            top: 0,
            width: width(),
            height: 4,
            overflow: 'hidden',
            backgroundColor: '#e5e5ea',
          }}
        >
          <If
            when={indeterminate()}
            else={
              <View
                style={{
                  height: 4,
                  width: width(),
                  backgroundColor: fill(),
                  opacity: queued()?.status === 'queued' ? 0.55 : 1,
                  transformOrigin: 'left',
                  transform: [{ scaleX: fraction() }],
                  transitionProperty: 'transform',
                  transitionDuration: reduceMotion() ? '0ms' : '200ms',
                  transitionTimingFunction: 'ease',
                }}
              />
            }
          >
            <View
              style={{ height: 4, width: 0.35 * width(), backgroundColor: fill(), ...slide.style }}
            />
          </If>
        </View>
      </If>
      <If when={failed() || skipped()}>
        <View
          testID={`page-status-${props.page().index + 1}`}
          style={{
            ...glassStyle('popover'),
            borderRadius: 12,
            position: 'absolute',
            right: 12,
            bottom: 16,
            maxWidth: Math.min(380, width() - 24),
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingHorizontal: 14,
            paddingVertical: 12,
          }}
        >
          <View style={{ flexShrink: 1, gap: 3 }}>
            <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
              {failed()
                ? tr('translationFailed')
                : skipped() === 'references'
                  ? tr('skippedReferences')
                  : tr('skippedLanguage')}
            </Text>
            <If when={failed() && failedDetail()}>
              <Text style={{ fontSize: 12, color: colors.secondary, numberOfLines: 4 }}>
                {failedDetail() ?? ''}
              </Text>
            </If>
          </View>
          <If when={failed()}>
            <View
              testID={`page-retry-${props.page().index + 1}`}
              role="button"
              accessibilityLabel={tr('retry')}
              onPress={() => retryPage(props.page())}
              class="items-center justify-center"
              style={{
                minHeight: 28,
                borderRadius: 6,
                paddingHorizontal: 9,
                paddingVertical: 4,
                backgroundColor: 'rgba(0,122,255,0.12)',
              }}
              hoverStyle={{ backgroundColor: 'rgba(0,122,255,0.20)' }}
            >
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.accent }}>
                {tr('retry')}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </>
  );
}
