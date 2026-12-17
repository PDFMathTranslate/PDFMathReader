import { Image, pixelRatio, resource, Text, View } from 'nsh';
import { Pdf } from 'pdf-native';
import { chrome } from '../shell/theme';
import { pageLayers } from './layers';
import type { PageGeometry } from './types';

const RENDER_STEP = 256;

/** One page: its rendered image with every page layer over it, in a 1-point frame. */
export function PageView(props: { page: () => PageGeometry }) {
  const width = () => props.page().widthPt * props.page().scale;
  const height = () => props.page().heightPt * props.page().scale;
  const pixels = () => Math.ceil((width() * pixelRatio()) / RENDER_STEP) * RENDER_STEP;
  const image = resource(
    () => ({ id: props.page().docId, index: props.page().index, pixels: pixels() }),
    (request) => Pdf.renderPage(request.id, request.index, request.pixels),
  );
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
        backgroundColor: '#ffffff',
        boxShadow: '0 2px 8px rgba(0,0,0,0.08), 0 14px 34px rgba(0,0,0,0.11)',
      }}
    >
      <View style={{ width: width(), height: height() }}>
        <If when={image()}>
          {(src) => (
            <Image
              src={src()}
              class="absolute inset-0"
              style={{ width: width(), height: height() }}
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
