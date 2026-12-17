import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { currentPage, goToPage, pageScale, zoomBy, zoomTo, ZOOM_STEP } from '../session';
import { t } from '../shell/strings';
import { symbols } from '../shell/symbols';
import { chrome, colors, fills } from '../shell/theme';
import { IconButton } from '../ui';

const HIDE_AFTER_MS = 1000;

/** Read inside JSX, so the theme's colours follow the appearance. */
const islandStyle = () =>
  ({
    minHeight: 40,
    padding: 5,
    gap: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: chrome.border,
    backgroundColor: fills.island,
    backdropFilter: 'blur(20px)',
    boxShadow: '0 3px 14px rgba(0,0,0,0.13)',
  }) as const;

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
        pointerEvents: props.visibility.visible() ? 'auto' : 'none',
        transitionProperty: 'opacity',
        transitionDuration: 160,
      }}
    >
      <View
        role="group"
        accessibilityLabel={t('zoom')}
        class="flex-row items-center"
        style={islandStyle()}
      >
        <IconButton
          testID="zoom-out"
          icon={symbols.minusMagnifyingglass}
          label={t('zoomOut')}
          size={28}
          iconSize={16}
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
        <IconButton
          testID="zoom-in"
          icon={symbols.plusMagnifyingglass}
          label={t('zoomIn')}
          size={28}
          iconSize={16}
          onPress={() => zoomBy(ZOOM_STEP)}
        />
      </View>
      <View
        role="group"
        accessibilityLabel={t('pageNavigator')}
        class="flex-row items-center"
        style={islandStyle()}
      >
        <IconButton
          testID="previous-page"
          icon={symbols.chevronUp}
          label={t('previousPage')}
          size={28}
          iconSize={16}
          onPress={() => goToPage(currentPage() - 1)}
        />
        <View class="flex-row items-center" style={{ gap: 4 }}>
          <Input
            testID="page-field"
            accessibilityLabel={t('pageNumber')}
            value={String(currentPage() + 1)}
            selectTextOnFocus
            onSubmit={({ text }) => {
              const page = parseNumber(text);
              if (page !== null) goToPage(Math.round(page) - 1);
            }}
            style={{ ...fieldStyle(), width: 42 }}
          />
          <Text style={{ fontSize: 12, color: colors.secondary }}>{`/ ${props.pageCount()}`}</Text>
        </View>
        <IconButton
          testID="next-page"
          icon={symbols.chevronDown}
          label={t('nextPage')}
          size={28}
          iconSize={16}
          onPress={() => goToPage(currentPage() + 1)}
        />
      </View>
    </View>
  );
}
