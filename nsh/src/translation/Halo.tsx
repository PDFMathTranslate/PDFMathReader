import { reduceMotion, View } from 'nsh';
import { pageColor } from '../reader/PageView';

/** How far the halo reaches past a paragraph's box, its corner radius and its tint. */
const HALO_INSET = 8;
const HALO_RADIUS = 24;
const HALO_TINT = 'rgba(0,122,255,0.04)';

/** Electron's comparison-mode hover surface (`controls.css` `.paragraph::before`, unlayered, so
 * it wins over the layered washes): a rounded tint of the accent at 4% that reaches 8 points
 * past the paragraph's box and fades in and out over 140 ms, for every paragraph and kernel
 * block. `box` is the paragraph's box in view points. */
export function Halo(props: {
  box: () => { left: number; top: number; width: number; height: number };
  shown: () => boolean;
}) {
  return (
    <View
      style={{
        pointerEvents: 'none',
        position: 'absolute',
        left: props.box().left - HALO_INSET,
        top: props.box().top - HALO_INSET,
        width: props.box().width + 2 * HALO_INSET,
        height: props.box().height + 2 * HALO_INSET,
        borderRadius: HALO_RADIUS,
        backgroundColor: pageColor(HALO_TINT),
        opacity: props.shown() ? 1 : 0,
        transitionProperty: 'opacity',
        transitionDuration: reduceMotion() ? '0ms' : '140ms',
        transitionTimingFunction: 'ease',
      }}
    />
  );
}
