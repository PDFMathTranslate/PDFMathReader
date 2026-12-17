import {
  effect,
  keymap,
  linkedSignal,
  type MotionSpec,
  Overlay,
  type Point,
  signal,
  Text,
  untracked,
  View,
  type ViewStyle,
  createMotion,
} from 'nsh';
import { reducedMotion as reduceMotion } from './shell/motion';
import { MOTION_CURVE, slow } from './shell/motion';
import { chrome, colors, glass, overlayGlass, solid } from './shell/theme';
import { liquidGlass, preferences } from './settings/preferences';

export { liquidGlass };

/** A window root's `macos` props: the sidebar material showing the desktop, drawn as in an active
 * window at all times (Electron's `vibrancy: 'sidebar'` with `visualEffectState: 'active'`; the
 * window's own `backdrop` turns grey when it loses the focus). None under Reduce transparency. */
export const windowMaterial = () =>
  preferences().reduceTransparency
    ? undefined
    : ({
        backdrop: { material: 'sidebar', blending: 'behindWindow', state: 'active' },
      } as const);

/** A window root's fill: nothing over the material, Electron's opaque one under Reduce
 * transparency. */
export const windowFill = () => (preferences().reduceTransparency ? solid.chrome : 'transparent');

/** The overlays that take Liquid Glass, as the Electron app's macOS Liquid Glass style draws them:
 * - `palette`: the highlight toolbar (`.annotation-toolbar`, a capsule);
 * - `popover`: the comment popovers and the search bar (`--reader-glass-*` at 22 points);
 * - `menu`: the glass context menu (`.reader-glass-menu`, 20 points);
 * - `marker`: a comment's round marker on the page margin (`.annotation-note`). */
export type GlassSurface = 'palette' | 'popover' | 'menu' | 'marker';

/** A view's look for a glass surface, read in JSX so that it follows the appearance: real Liquid
 * Glass on macOS 26 and later, behind the Electron app's translucent fill, rim and shadow, and
 * the same fill on a backdrop blur on earlier systems. While `liquidGlass()` is off (Liquid Glass
 * turned off or Reduce transparency on) it is Electron's solid material: an opaque `solid` fill,
 * a `--text` edge and no glass or blur. */
export function glassStyle(surface: GlassSurface): ViewStyle {
  const radius =
    surface === 'palette' ? 999 : surface === 'menu' ? 20 : surface === 'marker' ? 999 : 22;
  if (!liquidGlass())
    return {
      glassEffect: 'none',
      backdropFilter: 'none',
      backgroundColor: surface === 'palette' ? solid.palette : solid.surface,
      borderWidth: 1,
      borderColor: solid.border,
      borderCurve: 'continuous',
      borderRadius: radius,
      boxShadow: `inset 0 0 0 1px ${solid.innerEdge}, ${solid.shadow}`,
    };
  const rim = surface === 'palette' ? overlayGlass.surfaceRim : glass.rim;
  const inner = surface === 'palette' ? overlayGlass.innerEdge : glass.rim;
  const shadow =
    surface === 'palette'
      ? overlayGlass.surfaceShadow
      : surface === 'menu'
        ? overlayGlass.menuShadow
        : surface === 'popover'
          ? overlayGlass.popoverShadow
          : glass.shadow;
  return {
    glassEffect: 'regular',
    backdropFilter: 'blur(24px)',
    backgroundColor: surface === 'palette' ? overlayGlass.surface : glass.fill,
    borderWidth: 1,
    borderColor: rim,
    borderCurve: 'continuous',
    borderRadius: radius,
    boxShadow: `inset 0 1px 0 ${inner}, ${shadow}`,
  };
}

/** The annotation popups' entrance (`annotation-fade` in `ReadingAnnotations.vue`: 180 ms of
 * opacity and a 4-point rise, CSS `ease`), from the side of the anchor the popup went on. */
export function popoverIn(placement: 'top' | 'bottom' | 'left' | 'right' = 'bottom'): MotionSpec {
  return {
    duration: slow(POPOVER_MS),
    easing: 'ease',
    keyframes: { opacity: [0, 1], translateY: [placement === 'top' ? 4 : -4, 0] },
  };
}

/** The annotation popups' exit: `annotation-fade` played back. */
export function popoverOut(placement: 'top' | 'bottom' | 'left' | 'right' = 'bottom'): MotionSpec {
  return {
    duration: slow(POPOVER_MS),
    easing: 'ease',
    keyframes: { opacity: [1, 0], translateY: [0, placement === 'top' ? 4 : -4] },
  };
}

export const POPOVER_MS = 180;

/** `settings-motion` (`reader-layout.css`), used by the settings workspace and the search bar:
 * in over 180 ms from 5 points up at 98.5 %, out over 140 ms, both on `--motion-ease`. */
export const PANEL_IN_MS = 180;
export const PANEL_OUT_MS = 140;
const panelIn = (): MotionSpec => ({
  duration: slow(PANEL_IN_MS),
  easing: MOTION_CURVE,
  keyframes: { opacity: [0, 1], translateY: [-5, 0], scale: [0.985, 1] },
});
const panelOut = (): MotionSpec => ({
  duration: slow(PANEL_OUT_MS),
  easing: MOTION_CURVE,
  keyframes: { opacity: [1, 0], translateY: [0, -5], scale: [1, 0.985] },
});

/** A panel's `settings-motion`, made in the component that draws it: plays the entrance when it is
 * made and the exit while `closing()`. Spread the result into the panel's style. */
export function panelMotion(closing: () => boolean) {
  const motion = createMotion({ initial: { opacity: 0, translateY: -5, scale: 0.985 } });
  effect(() => {
    const spec = closing() ? panelOut() : panelIn();
    untracked(() => void motion.play(spec));
  });
  return motion.style;
}

/** The context menu's fade. Electron's glass menu appears and goes at once; this follows the
 * system's own menus, which fade. */
export const MENU_IN_MS = 120;
export const MENU_OUT_MS = 100;
const menuIn = (): MotionSpec => ({
  duration: slow(MENU_IN_MS),
  easing: 'easeOut',
  keyframes: { opacity: [0, 1] },
});
const menuOut = (): MotionSpec => ({
  duration: slow(MENU_OUT_MS),
  easing: 'easeIn',
  keyframes: { opacity: [1, 0] },
});

/** Keeps a popup's last value for `exitMs` after `source` lets go of it, so that it can play its
 * exit before it is removed: `value()` is what to show, `closing()` whether it is on its way out.
 * Shown again on its way out, it takes the new value at once. With reduced motion it goes at once.
 * The wait follows `slow` (`debug:motionScale`). */
export function presence<T>(source: () => T | null | undefined, exitMs: number) {
  let last: T | null = null;
  const value = linkedSignal<T | null>(() => {
    const current = source() ?? null;
    if (current !== null) {
      last = current;
      return current;
    }
    return untracked(reduceMotion) ? null : last;
  });
  const closing = () => (source() ?? null) === null && value() !== null;
  effect(() => {
    if (!closing()) return;
    const timer = setTimeout(() => {
      last = null;
      value.set(null);
    }, slow(exitMs));
    return () => clearTimeout(timer);
  });
  return { value, closing };
}

/** A row of a glass context menu, or a line between groups of rows. `shortcut` is the key shown
 * at the row's end (a `keymap` keystroke), as Electron's menus show keys they do not bind. */
export type GlassMenuEntry =
  | {
      label: string;
      onSelect: () => void;
      disabled?: boolean;
      testID?: string;
      shortcut?: string;
    }
  | 'separator';

interface GlassMenuState {
  entries: GlassMenuEntry[];
  at: Point;
  serial: number;
}

/** A glass context menu's state: `open(entries, at)` shows it at a point in the window (an event's
 * `pagePosition`), as `Menu.popup` takes them; `close()` hides it. Draw it with `<GlassMenu>`. */
export function createGlassMenu() {
  const state = signal<GlassMenuState | null>(null);
  let serial = 0;
  return {
    state,
    open(entries: GlassMenuEntry[], at: Point) {
      state.set({ entries, at, serial: ++serial });
    },
    close() {
      state.set(null);
    },
  };
}

export type GlassMenuController = ReturnType<typeof createGlassMenu>;

/** The app's one glass context menu, for views without a menu of their own: mount
 * `<GlassMenu menu={appGlassMenu} />` once in the window and call `popupGlassMenu`. */
export const appGlassMenu = createGlassMenu();

/** Shows the app's glass context menu at `at`, in place of `Menu.popup(items, at)`. */
export function popupGlassMenu(entries: GlassMenuEntry[], at: Point): void {
  appGlassMenu.open(entries, at);
}

function enabledRows(entries: GlassMenuEntry[]): number[] {
  return entries.flatMap((entry, index) =>
    entry !== 'separator' && !entry.disabled ? [index] : [],
  );
}

function MenuPopup(props: {
  menu: () => GlassMenuState;
  closing: () => boolean;
  close: () => void;
}) {
  const motion = createMotion({ initial: { opacity: 0 } });
  effect(() => {
    props.menu().serial;
    const spec = props.closing() ? menuOut() : menuIn();
    untracked(() => void motion.play(spec));
  });
  const rows = () => enabledRows(props.menu().entries);
  const active = linkedSignal(() => rows()[0] ?? -1);
  const step = (delta: number) => {
    const list = rows();
    if (!list.length) return;
    const at = list.indexOf(active());
    active.set(list[(at + delta + list.length) % list.length]);
  };
  const choose = (index: number) => {
    const entry = props.menu().entries[index];
    if (!entry || entry === 'separator' || entry.disabled) return;
    props.close();
    entry.onSelect();
  };
  effect(() => {
    if (props.closing()) return;
    return keymap.bind(
      {
        down: () => step(1),
        up: () => step(-1),
        home: () => active.set(rows()[0] ?? -1),
        end: () => active.set(rows()[rows().length - 1] ?? -1),
        enter: () => choose(active()),
        space: () => choose(active()),
        tab: props.close,
      },
      { when: 'always' },
    );
  });
  return (
    <Overlay
      anchor={props.menu().at}
      placement="bottom"
      align="start"
      margin={8}
      closing={props.closing()}
      onPressOutside={props.close}
      onCancel={props.close}
    >
      <View
        testID="glass-menu"
        role="menu"
        accessibilityLabel="Context menu"
        style={{
          ...glassStyle('menu'),
          minWidth: 210,
          maxWidth: 340,
          padding: 5,
          ...motion.style,
        }}
      >
        {props.menu().entries.map((entry, index) =>
          entry === 'separator' ? (
            <View
              accessible={false}
              style={{
                height: 1,
                marginVertical: 4,
                marginHorizontal: 8,
                backgroundColor: chrome.divider,
              }}
            />
          ) : (
            <View
              role="menuitem"
              testID={entry.testID}
              accessibilityLabel={entry.label}
              accessibilityState={{ disabled: entry.disabled, selected: active() === index }}
              onPress={() => choose(index)}
              onMouseEnter={() => !entry.disabled && active.set(index)}
              style={{
                minHeight: 28,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 18,
                paddingHorizontal: 11,
                paddingVertical: 5,
                borderRadius: 14,
                borderCurve: 'continuous',
                opacity: entry.disabled ? 0.45 : 1,
                backgroundColor: active() === index ? colors.accent : 'transparent',
              }}
            >
              <Text style={{ fontSize: 13, color: active() === index ? '#ffffff' : colors.text }}>
                {entry.label}
              </Text>
              {entry.shortcut ? (
                <Text
                  style={{
                    fontSize: 13,
                    color: active() === index ? 'rgb(255 255 255 / 0.8)' : colors.secondary,
                  }}
                >
                  {keymap.label(entry.shortcut)}
                </Text>
              ) : null}
            </View>
          ),
        )}
      </View>
    </Overlay>
  );
}

/** Draws a glass context menu (the Electron app's `.reader-glass-menu`): rows that take the
 * accent under the pointer and the arrow keys, Return or Space to choose, Escape, Tab or a press
 * outside to close. */
export function GlassMenu(props: { menu: GlassMenuController }) {
  const shown = presence(() => props.menu.state(), MENU_OUT_MS);
  return (
    <If when={shown.value()}>
      {(menu) => <MenuPopup menu={menu} closing={shown.closing} close={props.menu.close} />}
    </If>
  );
}
