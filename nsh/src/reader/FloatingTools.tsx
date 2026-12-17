import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { currentPage, pageScale, zoomBy, zoomTo, ZOOM_STEP } from '../session';
import { liquidGlass } from '../settings/preferences';
import { ChromeButton } from '../shell/ChromeButton';
import { MOTION_EASE, MOTION_MS, ms } from '../shell/motion';
import { t } from '../shell/strings';
import { symbols } from '../shell/symbols';
import { chrome, colors, glass, solid } from '../shell/theme';
import { jumpToPage, stepPage } from './mode';

const HIDE_AFTER_MS = 1000;

/** Electron's Liquid Glass capsules (`.floating-zoom`, `.page-navigator`): the regular material
 * with its rim, shadow and 22-point corners, tinted with `--reader-glass-fill`; the blur stands in
 * before macOS 26. With `liquidGlass()` off they take Electron's solid `--chrome-solid` fill and
 * edge instead. Read inside JSX, so the theme's colours and the setting follow. */
export const islandStyle = () =>
  liquidGlass()
    ? ({
        minHeight: 40,
        padding: 5,
        gap: 5,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: glass.rim,
        backgroundColor: 'transparent',
        glassEffect: 'regular',
        glassTintColor: glass.fill,
        backdropFilter: 'blur(22px) saturate(140%)',
        boxShadow: glass.shadow,
      } as const)
    : ({
        minHeight: 40,
        padding: 5,
        gap: 5,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: solid.border,
        backgroundColor: solid.surface,
        boxShadow: solid.shadow,
      } as const);

const fieldStyle = () =>
  ({
    height: 28,
    borderRadius: 5,
    backgroundColor: chrome.raised,
    fontSize: 12,
    textAlign: 'center',
    color: colors.text,
    paddingHorizontal: 4,
  }) as const;

/** Shows the floating tools while the pages scroll and hides them a second after. */
export function createToolsVisibility() {
  const visible = signal(false);
  let held = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hideLater = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (!held) visible.set(false);
    }, HIDE_AFTER_MS);
  };
  return {
    visible,
    reveal() {
      visible.set(true);
      hideLater();
    },
    hold(value: boolean) {
      held = value;
      if (value) visible.set(true);
      else hideLater();
    },
  };
}

function parseNumber(text: string): number | null {
  const value = Number.parseFloat(text.replace('%', '').trim());
  return Number.isFinite(value) ? value : null;
}

/** The zoom and page capsules at the bottom right. They come and go as Electron's
 * `navigator-motion` does: fading and rising 6 points over 160 ms on the motion curve. The arrows
 * step a row and the page field jumps, both animated, as Electron's page navigator. */
export function FloatingTools(props: {
  pageCount: () => number;
  visibility: ReturnType<typeof createToolsVisibility>;
}) {
  return (
    <View
      testID="floating-tools"
      onMouseEnter={() => props.visibility.hold(true)}
      onMouseLeave={() => props.visibility.hold(false)}
      class="absolute flex-row"
      style={{
        right: 22,
        bottom: 22,
        gap: 8,
        opacity: props.visibility.visible() ? 1 : 0,
        transform: [{ translateY: props.visibility.visible() ? 0 : 6 }],
        pointerEvents: props.visibility.visible() ? 'auto' : 'none',
        transitionProperty: 'opacity, transform',
        transitionDuration: ms(MOTION_MS),
        transitionTimingFunction: MOTION_EASE,
      }}
    >
      <View
        role="group"
        accessibilityLabel={t('zoom')}
        class="flex-row items-center"
        style={islandStyle()}
      >
        <ChromeButton
          testID="zoom-out"
          icon={symbols.minusMagnifyingglass}
          label={t('zoomOut')}
          onPress={() => zoomBy(-ZOOM_STEP)}
        />
        <Input
          testID="zoom-field"
          accessibilityLabel={t('zoomPercentage')}
          value={`${Math.round(pageScale() * 100)}%`}
          selectTextOnFocus
          onSubmit={({ text }) => {
            const percent = parseNumber(text);
            if (percent !== null) zoomTo(percent / 100);
          }}
          style={{ ...fieldStyle(), width: 52 }}
        />
        <ChromeButton
          testID="zoom-in"
          icon={symbols.plusMagnifyingglass}
          label={t('zoomIn')}
          onPress={() => zoomBy(ZOOM_STEP)}
        />
      </View>
      <View
        role="group"
        accessibilityLabel={t('pageNavigator')}
        class="flex-row items-center"
        style={islandStyle()}
      >
        <ChromeButton
          testID="previous-page"
          icon={symbols.chevronUp}
          label={t('previousPage')}
          onPress={() => stepPage(-1)}
        />
        <View class="flex-row items-center" style={{ gap: 4 }}>
          <Input
            testID="page-field"
            accessibilityLabel={t('pageNumber')}
            value={String(currentPage() + 1)}
            selectTextOnFocus
            onSubmit={({ text }) => {
              const page = parseNumber(text);
              if (page !== null) jumpToPage(Math.round(page) - 1);
            }}
            style={{ ...fieldStyle(), width: 42 }}
          />
          <Text style={{ fontSize: 12, color: colors.secondary }}>{`/ ${props.pageCount()}`}</Text>
        </View>
        <ChromeButton
          testID="next-page"
          icon={symbols.chevronDown}
          label={t('nextPage')}
          onPress={() => stepPage(1)}
        />
      </View>
    </View>
  );
}
