import { colorScheme, signal, Text, View } from 'nsh';
import { reducedMotion as reduceMotion } from './motion';
import { liquidGlass, preferences } from '../settings/preferences';
import { colors, glass } from './theme';

/** How long Electron's `notifyCopy` shows a toast by default. */
const TOAST_MS = 1800;
/** Electron's `.copy-toast` enter and leave transition: opacity and a 6-point rise, 140 ms. */
const TOAST_FADE_MS = 140;

const message = signal('');
const shown = signal(false);
let timer: ReturnType<typeof setTimeout> | undefined;

/** The capsule's material: Electron's `.copy-toast` (light 92% / dark 94% fill, 18-point blur,
 * the popover shadow, 24-point corners), its opaque dark fill under Reduce transparency, and
 * its Liquid Glass variant (the neutral Regular material, a rim, a full capsule). */
function material() {
  const dark = colorScheme() === 'dark';
  if (liquidGlass())
    return {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: glass.rim,
      backgroundColor: glass.fill,
      backdropFilter: 'blur(24px) saturate(140%)',
      boxShadow: dark
        ? `inset 0 1px 0 ${glass.rim}, 0 8px 26px rgba(0, 0, 0, 0.28)`
        : `inset 0 1px 0 ${glass.rim}, 0 7px 24px rgba(0, 0, 0, 0.13)`,
    };
  return {
    borderRadius: 24,
    backgroundColor: dark
      ? preferences().reduceTransparency
        ? '#28282b'
        : 'rgba(40, 40, 43, 0.94)'
      : 'rgba(245, 245, 245, 0.92)',
    backdropFilter: 'blur(18px)',
    boxShadow: '0 12px 32px rgba(0, 0, 0, 0.17), 0 2px 8px rgba(0, 0, 0, 0.1)',
  };
}

/** Shows `text` in the toast at the bottom of the window for `duration` ms, replacing the one
 * showing, as Electron's `notifyCopy` does; a second line shows as its detail. */
export function showToast(text: string, duration = TOAST_MS): void {
  clearTimeout(timer);
  message.set(text);
  shown.set(true);
  timer = setTimeout(() => shown.set(false), duration);
}

/** Electron's `.copy-toast`: a status capsule centred 28 points above the window's bottom edge,
 * 13-point text on a translucent light fill, that ignores the pointer and fades in and out
 * rising 6 points over 140 ms (at once while the system reduces motion). Mount it once, last,
 * over the window's content. */
export function Toast() {
  const lines = () => message().split('\n');
  return (
    <View
      class="absolute"
      style={{
        left: 24,
        right: 24,
        bottom: 28,
        alignItems: 'center',
        pointerEvents: 'none',
      }}
    >
      <View
        testID="toast"
        role="status"
        accessibilityLabel={shown() ? message() : undefined}
        style={{
          maxWidth: 640,
          paddingVertical: 10,
          paddingHorizontal: 18,
          ...material(),
          opacity: shown() ? 1 : 0,
          transform: [{ translateY: shown() ? 0 : 6 }],
          transitionProperty: 'opacity, transform',
          transitionDuration: `${reduceMotion() ? 0 : TOAST_FADE_MS}ms`,
          transitionTimingFunction: 'ease',
        }}
      >
        <Text style={{ fontSize: 13, color: colors.text }}>{lines()[0]}</Text>
        <If when={lines().length > 1}>
          <Text style={{ fontSize: 13, marginTop: 4, color: colors.secondary, numberOfLines: 1 }}>
            {lines().slice(1).join(' ').trim()}
          </Text>
        </If>
      </View>
    </View>
  );
}
