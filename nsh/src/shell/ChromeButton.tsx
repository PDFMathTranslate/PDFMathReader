import { type JSX, View } from 'nsh';
import { liquidGlass } from '../settings/preferences';
import { Icon } from '../ui';
import { MOTION_EASE, MOTION_MS, ms } from './motion';
import type { symbols } from './symbols';
import { chrome, glass, solid } from './theme';

type Symbol = (typeof symbols)[keyof typeof symbols];

/** A capsule control of the Electron app's Liquid Glass chrome. A `lens` is a toolbar button
 * (38 × 34): a clear glass capsule with Electron's gradient, rim and top highlight, brightening on
 * hover. Without it the capsule is a floating island's button (28 × 28), bare until hovered. Both
 * take the accent at 18 % while pressed and shrink to 97 % over Electron's 160 ms motion. */
export function ChromeButton(props: {
  icon: Symbol;
  label: string;
  onPress: () => void;
  testID?: string;
  lens?: boolean;
  width?: number;
  height?: number;
  iconSize?: number;
  color?: string;
  pressed?: boolean;
  expanded?: boolean;
  children?: JSX.Element;
}) {
  const width = () => props.width ?? (props.lens ? 38 : 28);
  const height = () => props.height ?? (props.lens ? 34 : 28);
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ pressed: props.pressed, expanded: props.expanded }}
      tooltip={props.label}
      desktop={{ windowDrag: false }}
      onPress={props.onPress}
      class="items-center justify-center"
      hoverStyle={{ backgroundColor: props.lens ? glass.lensHover : chrome.hover }}
      activeStyle={{ backgroundColor: glass.pressed, transform: [{ scale: 0.97 }] }}
      style={{
        width: width(),
        height: height(),
        borderRadius: height() / 2,
        ...(props.lens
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
          size={props.iconSize ?? (props.lens ? 20 : 16)}
          color={props.color}
        />
      )}
    </View>
  );
}
