import { signal, View, type ViewRef } from 'nsh';
import { toolbarHeight } from '../session';

/** Where Electron pins its top-right popovers (`.settings`, `.paragraph-detail`,
 * `.companion-connections-popover`): 10 points under the toolbar and 14 from the window's right
 * edge. Popovers place themselves under this point, their right edges on it. */
export const CORNER_MARGIN = 14;

/** The point popovers pin to, while the reader shows it; `null` otherwise. */
export const cornerAnchor = signal<ViewRef | null>(null);

/** A 1-point view at the corner point, for `Overlay` and `Popover` to anchor to with
 * `placement="bottom"` and `align="end"`. Mount it once in the reader. */
export function CornerAnchor() {
  return (
    <View
      ref={(node: ViewRef) => cornerAnchor.set(node)}
      style={{
        position: 'absolute',
        pointerEvents: 'none',
        right: CORNER_MARGIN,
        top: toolbarHeight() + 9,
        width: 1,
        height: 1,
      }}
    />
  );
}
