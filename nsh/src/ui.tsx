import { Image, type JSX, View } from 'nsh';
import { colors } from './shell/theme';
import type { symbols } from './shell/symbols';

type Symbol = (typeof symbols)[keyof typeof symbols];

export function Icon(props: { src: Symbol; size?: number; color?: string }) {
  const size = () => props.size ?? 22;
  return (
    <Image
      src={props.src}
      style={{ width: size(), height: size(), tintColor: props.color ?? colors.secondary }}
    />
  );
}

/** A borderless toolbar button: a square that fills on hover and press, as AppKit's. */
export function IconButton(props: {
  icon: Symbol;
  label: string;
  onPress: () => void;
  testID?: string;
  size?: number;
  iconSize?: number;
  color?: string;
  pressed?: boolean;
  expanded?: boolean;
  children?: JSX.Element;
}) {
  const size = () => props.size ?? 36;
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ pressed: props.pressed, expanded: props.expanded }}
      onPress={props.onPress}
      class="items-center justify-center rounded-[6px] hover:bg-[rgba(0,0,0,0.055)] active:bg-[rgba(0,0,0,0.09)]"
      style={{ width: size(), height: size() }}
    >
      {props.children ?? <Icon src={props.icon} size={props.iconSize} color={props.color} />}
    </View>
  );
}
