import { signal, Text, untracked, View } from 'nsh';
import { Input } from 'nsh/base';
import { currentPage, fullScreen, pageScale, zoomBy, zoomTo, ZOOM_STEP } from '../session';
import { liquidGlass } from '../settings/preferences';
import { ChromeButton } from '../shell/ChromeButton';
import { MOTION_EASE, MOTION_MS, ms } from '../shell/motion';
import { t } from '../shell/strings';
import { symbols } from '../shell/symbols';
import { chrome, colors, glass, solid } from '../shell/theme';
import { toolbarHint } from '../shell/Toolbar';
import { jumpToPage, pagesPerRow, readingDirection, stepPage } from './mode';
import { ScrubField } from './ScrubField';

/** Whether Previous or Next Page has a row to go to, as Electron's `canStep`: its chevrons are
 * disabled on the first and the last row. */
function canStep(delta: 1 | -1, pageCount: number): boolean {
  const count = readingDirection() === 'horizontal' ? 1 : pagesPerRow();
  const row = Math.floor(currentPage() / count) + delta;
  return row >= 0 && row * count < pageCount;
}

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
  let hovered = false;
  let focused = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const hideLater = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (!hovered && !focused) visible.set(false);
    }, HIDE_AFTER_MS);
  };
  return {
    visible,
    reveal() {
      visible.set(true);
      hideLater();
    },
    /** Keeps the tools while the pointer is over them or the focus is in them, as Electron's
     * `holdNavigator`. */
    hold(value: boolean, by: 'pointer' | 'focus') {
      if (by === 'pointer') hovered = value;
      else focused = value;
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
 * step a row and the page field jumps, both animated, as Electron's page navigator. Full screen
 * hides them, as Electron's `.is-fullscreen .reader-floating-tools`. */
export function FloatingTools(props: {
  pageCount: () => number;
  visibility: ReturnType<typeof createToolsVisibility>;
}) {
  const shown = () => props.visibility.visible() && !fullScreen();
  /** What is typed in the zoom field while it is being edited; `null` shows the zoom. */
  const zoomEntry = signal<string | null>(null);
  /** The page field's text while it is being edited or scrubbed; `null` shows the current page. */
  const pageEntry = signal<string | null>(null);
  const submitPage = (text?: string) => {
    const entry = text ?? untracked(pageEntry);
    pageEntry.set(null);
    if (entry === null) return;
    const page = parseNumber(entry);
    if (page !== null) jumpToPage(Math.round(page) - 1);
  };
  /** Electron's `submitZoom`, on return or when the field loses its focus after an edit: a
   * percentage (the % sign optional) zooms there; anything else leaves the zoom and shows it. */
  const submitZoom = (text?: string) => {
    const entry = text ?? untracked(zoomEntry);
    zoomEntry.set(null);
    if (entry === null) return;
    const percent = parseNumber(entry);
    if (percent !== null) zoomTo(percent / 100);
  };
  return (
    <View
      testID="floating-tools"
      onMouseEnter={() => props.visibility.hold(true, 'pointer')}
      onMouseLeave={() => props.visibility.hold(false, 'pointer')}
      onFocusIn={() => props.visibility.hold(true, 'focus')}
      onFocusOut={() => props.visibility.hold(false, 'focus')}
      class="absolute flex-row"
      style={{
        right: 22,
        bottom: 22,
        gap: 8,
        opacity: shown() ? 1 : 0,
        transform: [{ translateY: shown() ? 0 : 6 }],
        pointerEvents: shown() ? 'auto' : 'none',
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
          tooltip={toolbarHint(t('zoomOut'), 'zoomOut')}
          onPress={() => zoomBy(-ZOOM_STEP)}
        />
        <ScrubField
          testID="zoom-scrub"
          read={() => untracked(pageScale)}
          write={(value) => {
            zoomEntry.set(null);
            zoomTo(value, false);
          }}
          deltaToValue={(value, delta) => value * Math.exp(delta * 0.06)}
          min={0.1}
          max={4}
          pixelsPerStep={18}
        >
          <Input
            testID="zoom-field"
            accessibilityLabel={t('zoomPercentage')}
            tooltip={t('chooseZoomPercentage')}
            value={zoomEntry() ?? `${Math.round(pageScale() * 100)}%`}
            selectTextOnFocus
            onChange={({ value }) => zoomEntry.set(value)}
            onSubmit={({ text }) => submitZoom(text)}
            onBlur={() => submitZoom()}
            style={{ ...fieldStyle(), width: 52 }}
          />
        </ScrubField>
        <ChromeButton
          testID="zoom-in"
          icon={symbols.plusMagnifyingglass}
          label={t('zoomIn')}
          tooltip={toolbarHint(t('zoomIn'), 'zoomIn')}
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
          disabled={!canStep(-1, props.pageCount())}
          onPress={() => stepPage(-1)}
        />
        <View class="flex-row items-center" style={{ gap: 4 }}>
          <ScrubField
            testID="page-scrub"
            read={() => parseNumber(untracked(pageEntry) ?? '') ?? untracked(currentPage) + 1}
            write={(value) => pageEntry.set(String(Math.round(value)))}
            deltaToValue={(value, delta) => Math.round(value + delta)}
            min={1}
            max={Math.max(1, props.pageCount())}
            pixelsPerStep={18}
            onCommit={() => submitPage()}
          >
            <Input
              testID="page-field"
              accessibilityLabel={t('pageNumber')}
              value={pageEntry() ?? String(currentPage() + 1)}
              selectTextOnFocus
              onChange={({ value }) => pageEntry.set(value)}
              onSubmit={({ text }) => submitPage(text)}
              onBlur={() => submitPage()}
              style={{ ...fieldStyle(), width: 42 }}
            />
          </ScrubField>
          <Text style={{ fontSize: 12, color: colors.secondary }}>{`/ ${props.pageCount()}`}</Text>
        </View>
        <ChromeButton
          testID="next-page"
          icon={symbols.chevronDown}
          label={t('nextPage')}
          disabled={!canStep(1, props.pageCount())}
          onPress={() => stepPage(1)}
        />
      </View>
    </View>
  );
}
