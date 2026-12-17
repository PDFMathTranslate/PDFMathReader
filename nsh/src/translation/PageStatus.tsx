import { computed, Text, View } from 'nsh';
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
  const fraction = () =>
    queued()?.status === 'queued' ? 0.12 : Math.max(0.04, queued()?.fraction ?? 0);
  return (
    <>
      <If when={pending()}>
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
            backgroundColor: chrome.pressed,
          }}
        >
          <View
            style={{
              height: 4,
              backgroundColor: colors.accent,
              width: fraction() * width(),
              opacity: queued()?.status === 'queued' ? 0.55 : 1,
            }}
          />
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
              style={{ borderRadius: 6, paddingHorizontal: 9, paddingVertical: 4 }}
              hoverStyle={{ backgroundColor: chrome.hover }}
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
