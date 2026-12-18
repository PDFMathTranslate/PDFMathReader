import { type JSX, View } from 'nsh';
import { liquidGlass, preferences } from '../settings/preferences';
import { Icon } from '../ui';
import { MOTION_EASE, MOTION_MS, ms } from './motion';
import type { symbols } from './symbols';
import { chrome, colors, glass, solid } from './theme';

type Symbol = (typeof symbols)[keyof typeof symbols];

/** A capsule control of the Electron app's Liquid Glass chrome. A `lens` is a toolbar button
 * (36 × 34, its symbol 24 in the text colour): a clear glass capsule with Electron's gradient, rim and top highlight, brightening on
 * hover. Without it the capsule is a floating island's button (28 × 28), bare until hovered. Both
 * take the accent at 18 % while pressed and shrink to 97 % over Electron's 160 ms motion. Under
 * Electron's default (non-glass) interface style a lens is its plain `.icon-button`: 36 × 36 with
 * 12-point corners, bare until hovered. */
export function ChromeButton(props: {
  icon: Symbol;
  label: string;
  /** The hover text, when it differs from the accessibility label. */
  tooltip?: string;
  onPress: () => void;
  testID?: string;
  lens?: boolean;
  width?: number;
  height?: number;
  iconSize?: number;
  color?: string;
  pressed?: boolean;
  expanded?: boolean;
  /** Dimmed to Electron's 48 % and deaf to presses and hover, as a disabled `<button>`. */
  disabled?: boolean;
  children?: JSX.Element;
}) {
  const plain = () => props.lens && preferences().interfaceStyle === 'default';
  const width = () => props.width ?? (props.lens ? 36 : 28);
  const height = () => props.height ?? (plain() ? 36 : props.lens ? 34 : 28);
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{
        pressed: props.pressed,
        expanded: props.expanded,
        disabled: props.disabled || undefined,
      }}
      tooltip={props.tooltip ?? props.label}
      desktop={{ windowDrag: false }}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      class="items-center justify-center"
      hoverStyle={
        props.disabled
          ? {}
          : plain()
            ? { backgroundColor: chrome.hover, borderColor: chrome.border }
            : { backgroundColor: props.lens ? glass.lensHover : chrome.hover }
      }
      activeStyle={
        props.disabled ? {} : { backgroundColor: glass.pressed, transform: [{ scale: 0.97 }] }
      }
      style={{
        width: width(),
        height: height(),
        borderRadius: plain() ? 12 : height() / 2,
        borderCurve: 'continuous',
        opacity: props.disabled ? 0.48 : 1,
        ...(plain()
          ? { borderWidth: 1, borderColor: 'transparent' }
          : props.lens
            ? liquidGlass()
              ? {
                  borderWidth: 1,
                  borderColor: glass.lensEdge,
                  backgroundImage: glass.lens,
                  boxShadow: glass.lensShadow,
                  glassEffect: 'clear interactive',
                }
              : {
                  borderWidth: 1,
                  borderColor: solid.border,
                  backgroundColor: solid.palette,
                  boxShadow: `inset 0 1px 0 ${solid.innerEdge}`,
                }
            : {}),
        transitionProperty: 'colors, transform',
        transitionDuration: ms(MOTION_MS),
        transitionTimingFunction: MOTION_EASE,
      }}
    >
      {props.children ?? (
        <Icon
          src={props.icon}
          size={props.iconSize ?? (props.lens ? 24 : 16)}
          color={props.color ?? (props.lens ? colors.text : undefined)}
        />
      )}
    </View>
  );
}
