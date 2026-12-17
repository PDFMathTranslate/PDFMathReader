import { colorScheme, computed, Image, pixelRatio, resource, Text, View } from 'nsh';
import { Pdf } from 'pdf-native';
import { chrome } from '../shell/theme';
import { pageLayers } from './layers';
import type { PageGeometry } from './types';

const RENDER_STEP = 256;

/** How much Electron's dark appearance inverts pages, sidebar thumbnails and document previews:
 * `[data-appearance='dark'] .reader .page, .sidebar .thumb canvas { filter: invert(0.75) }`. */
export const DARK_PAGE_INVERT = 0.75;
export const DARK_PAGE_FILTER = `invert(${DARK_PAGE_INVERT})`;

/** The filter of a page's or a thumbnail's image: Electron's `invert(0.75)` in the dark
 * appearance, none in the light. Read it in JSX (`style={{ filter: pageFilter() }}` on an
 * `Image`) so it follows the appearance. Views cannot invert on macOS, so their colours on a page
 * go through `pageColor` instead. */
export function pageFilter(): string | undefined {
  return colorScheme() === 'dark' ? DARK_PAGE_FILTER : undefined;
}

const COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$|^rgba?\(([^)]+)\)$/i;

/** `color` as it shows on a page: unchanged in the light appearance and through `invert(0.75)` in
 * the dark, as Electron's filter on the whole page draws its overlays. The alpha is kept, which
 * gives what inverting the composited page would (the filter is affine). Colours it cannot read
 * (names, gradients) come back as they are. */
export function pageColor(color: string): string {
  if (colorScheme() !== 'dark') return color;
  const match = COLOR.exec(color.trim());
  if (!match) return color;
  let channels: number[];
  let alpha = 1;
  if (match[1]) {
    const hex =
      match[1].length === 3 ? [...match[1]].map((digit) => digit + digit).join('') : match[1];
    channels = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  } else {
    const parts = match[2]
      .split(/[\s,/]+/)
      .filter(Boolean)
      .map(Number.parseFloat);
    channels = parts.slice(0, 3);
    if (parts.length > 3) alpha = parts[3];
  }
  const [red, green, blue] = channels.map((value) =>
    Math.round(DARK_PAGE_INVERT * (255 - value) + (1 - DARK_PAGE_INVERT) * value),
  );
  return alpha === 1 ? `rgb(${red},${green},${blue})` : `rgba(${red},${green},${blue},${alpha})`;
}

/** The paper behind a page's or a thumbnail's image: white, `#404040` in the dark appearance. */
export function paperColor(): string {
  return pageColor('#ffffff');
}

/** One page: its rendered image with every page layer over it, in a 1-point frame. As in
 * Electron, where a page's canvas is repainted in place, a page shows its last image (stretched
 * to a new zoom) until the sharper one arrives, and an image appears without a fade. */
export function PageView(props: { page: () => PageGeometry }) {
  const width = () => props.page().widthPt * props.page().scale;
  const height = () => props.page().heightPt * props.page().scale;
  const pixels = () => Math.ceil((width() * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const pageKey = () => `${props.page().docId}:${props.page().index}`;
  const image = resource(
    () => ({ id: props.page().docId, index: props.page().index, pixels: pixels() }),
    async (request) => ({
      key: `${request.id}:${request.index}`,
      src: await Pdf.renderPage(request.id, request.index, request.pixels),
    }),
  );
  /** The page's latest image, also while a sharper one renders (the resource has none while a
   * new size loads), and the one before it, which shows until the new one has loaded; never
   * another page's, which a recycled cell would otherwise show until its own arrives. */
  let last: { key: string; src: string } | undefined;
  let before: { key: string; src: string } | undefined;
  const current = computed(() => {
    const loaded = image();
    if (loaded && loaded.src !== last?.src) {
      before = last?.key === loaded.key ? last : undefined;
      last = loaded;
    }
    const key = pageKey();
    if (last?.key !== key) return undefined;
    return { src: last.src, placeholder: before?.key === key ? before.src : undefined };
  });
  return (
    <View
      testID={`page-${props.page().index + 1}`}
      accessibilityLabel={`Page ${props.page().index + 1}`}
      style={{
        width: width() + 2,
        height: height() + 2,
        borderWidth: 1,
        borderColor: chrome.pageEdge,
        borderRadius: 1,
        backgroundColor: paperColor(),
        boxShadow: '0 2px 8px rgba(0,0,0,0.08), 0 14px 34px rgba(0,0,0,0.11)',
      }}
    >
      <View style={{ width: width(), height: height() }}>
        <If when={current()}>
          {(shown) => (
            <Image
              src={shown().src}
              placeholder={shown().placeholder}
              fadeDuration={0}
              class="absolute inset-0"
              style={{ width: width(), height: height(), filter: pageFilter() }}
            />
          )}
        </If>
        <If when={image.error()}>
          <View class="absolute inset-0 items-center justify-center p-4">
            <Text class="text-sm text-destructive">{String(image.error())}</Text>
          </View>
        </If>
        {pageLayers.map((Layer) => (
          <View class="absolute inset-0" style={{ pointerEvents: 'box-none' }}>
            <Layer page={props.page} />
          </View>
        ))}
      </View>
    </View>
  );
}
