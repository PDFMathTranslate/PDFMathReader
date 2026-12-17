import { View } from 'nsh';
import { immersiveHeaderHidden } from '../navigation/immersive';
import { fullScreen, toolbarHeight } from '../session';
import { liquidGlass } from '../settings/preferences';
import { glass } from './theme';

/** How far the titlebar's material reaches below the bar, as Electron's `inset: 0 0 -28px`. */
export const TITLEBAR_OVERHANG = 28;

/** The neutral band behind a surface's content under the Liquid Glass titlebar. Electron's seven
 * stacked backdrop filters lay the translucent page fill over itself, so its titlebar hides the
 * desktop behind the window where the rest of the surface shows it. NSH's filters add nothing to
 * a surface's opacity, so the surface has this fill there instead, fading as Electron's does. It
 * lies behind the pages: they still show through the blur as they scroll under the bar. Put it
 * first in the surface. */
export function TitlebarWash(props: { surface: 'page' | 'sidebar' }) {
  return (
    <If when={liquidGlass() && !immersiveHeaderHidden() && !fullScreen()}>
      <View
        testID={`titlebar-wash-${props.surface}`}
        class="absolute left-0 right-0 top-0"
        style={{
          height: toolbarHeight() + TITLEBAR_OVERHANG,
          pointerEvents: 'none',
          backgroundImage: props.surface === 'page' ? glass.pageWash : glass.sidebarWash,
        }}
      />
    </If>
  );
}
