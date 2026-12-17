import { colorScheme, computed, effect, Image, pixelRatio, resource, Text, View } from 'nsh';
import { Pdf } from 'pdf-native';
import { foreground, pageImagesReleased } from '../activity/activity';
import { pageFrame } from '../aids/display';
import { renderRevision } from '../aids/watermark';
import { preferences } from '../settings/preferences';
import { chrome } from '../shell/theme';
import { compactY, keptBands, requestPageScan } from '../translation/compaction';
import { pageLayers } from './layers';
import { type PageGeometry, shownHeight, shownWidth } from './types';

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

/** One page: its rendered image with every page layer over it, in a 1-point frame around what
 * the page crop leaves of it (the whole page, shifted and clipped). As in
 * Electron, where a page's canvas is repainted in place, a page shows its last image (stretched
 * to a new zoom) until the sharper one arrives, and an image appears without a fade. Outside the
 * foreground with Reduce resource usage on, it renders nothing new, and once the page images are
 * released (`pageImagesReleased`) it shows its paper alone until the reader comes back. */
export function PageView(props: { page: () => PageGeometry }) {
  const width = () => props.page().widthPt * props.page().scale;
  const fullHeight = () => props.page().heightPt * props.page().scale;
  /** The page's height as drawn: shorter by Optimize Paragraph Gaps' cuts. */
  const height = () =>
    props.page().cuts?.length ? shownHeight(props.page()) * props.page().scale : fullHeight();
  /** The bands of the page image the cuts keep, each placed where it shows. */
  const bands = computed(() => {
    const page = props.page();
    if (!page.cuts?.length) return null;
    return keptBands(page.heightPt, page.cuts).map((band) => ({
      key: `${band.start}`,
      top: compactY(page, band.start) * page.scale,
      start: band.start * page.scale,
      height: (band.end - band.start) * page.scale,
    }));
  });
  effect(() => {
    if (preferences().optimizeParagraphGaps)
      requestPageScan(props.page().docId, props.page().index);
  });
  const shown = () => ({
    width: shownWidth(props.page()) * props.page().scale,
    height: shownHeight(props.page()) * props.page().scale,
    left: -(props.page().crop?.left ?? 0) * width(),
    top: -(props.page().crop?.top ?? 0) * height(),
  });
  const pixels = () => Math.ceil((width() * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const pageKey = () => `${props.page().docId}:${props.page().index}`;
  /** What to render: the page at its size, except outside the foreground with Reduce resource
   * usage on, where the request stays as it was (Electron's `suspendRendering`). */
  let request: { id: string; index: number; pixels: number; revision: number } | undefined;
  const image = resource(
    () => {
      const next = {
        id: props.page().docId,
        index: props.page().index,
        pixels: pixels(),
        revision: renderRevision(),
      };
      if (!foreground() && request?.id === next.id && request.index === next.index) return request;
      request = next;
      return next;
    },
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
    if (last?.key !== key || pageImagesReleased()) return undefined;
    return { src: last.src, placeholder: before?.key === key ? before.src : undefined };
  });
  return (
    <View
      testID={`page-${props.page().index + 1}`}
      accessibilityLabel={`Page ${props.page().index + 1}`}
      style={{
        width: shown().width + pageFrame(),
        height: shown().height + pageFrame(),
        borderWidth: pageFrame() / 2,
        borderColor: chrome.pageEdge,
        borderRadius: 1,
        backgroundColor: paperColor(),
        boxShadow: '0 2px 8px rgba(0,0,0,0.08), 0 14px 34px rgba(0,0,0,0.11)',
      }}
    >
      <View style={{ width: shown().width, height: shown().height, overflow: 'hidden' }}>
        <View
          class="absolute"
          style={{ left: shown().left, top: shown().top, width: width(), height: height() }}
        >
          <If when={current()}>
            {(shown) => (
              <If
                when={bands()}
                else={
                  <Image
                    testID={`page-image-${props.page().index + 1}`}
                    src={shown().src}
                    placeholder={shown().placeholder}
                    fadeDuration={0}
                    class="absolute inset-0"
                    style={{ width: width(), height: height(), filter: pageFilter() }}
                  />
                }
              >
                {(list) => (
                  <Each of={list()} key={(band) => band.key}>
                    {(band) => (
                      <View
                        class="absolute"
                        style={{
                          left: 0,
                          top: band().top,
                          width: width(),
                          height: band().height,
                          overflow: 'hidden',
                        }}
                      >
                        <Image
                          testID={`page-image-${props.page().index + 1}`}
                          src={shown().src}
                          placeholder={shown().placeholder}
                          fadeDuration={0}
                          class="absolute"
                          style={{
                            left: 0,
                            top: -band().start,
                            width: width(),
                            height: fullHeight(),
                            filter: pageFilter(),
                          }}
                        />
                      </View>
                    )}
                  </Each>
                )}
              </If>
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
    </View>
  );
}
