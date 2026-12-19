import process from 'process';
import { Image, mount, resource, signal, Storage, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { AnnotationLayer } from '../src/annotations/AnnotationLayer';
import { annotationsVisible, hasAnnotations } from '../src/annotations/state';
import type { PageGeometry } from '../src/reader/types';
import { Toast } from '../src/shell/Toast';
import { samplePdf } from './sample-pdf';

/** Page 1 of a generated paper at scale 1 with the annotation layer over
 * it. `seed` in storage names the paper, so a second launch with the same
 * seed opens the same document. Entry of `annotations.test.tsx`. */
const LINES = [
  'Synthetic control methods for comparative case studies',
  '',
  ...Array.from({ length: 34 }, (_, index) =>
    index === 19
      ? 'The estimator compares the treated unit with a weighted com-'
      : index === 20
        ? 'bination of control units chosen to match the treated unit.'
        : `Line ${index + 1} of the body text describes the data and the estimation.`,
  ),
];

const doc = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const seed = (await Storage.getItem('seed')) ?? String(Date.now());
  const info = await Pdf.importBytes('paper.pdf', samplePdf([[...LINES, `Seed ${seed}`]]));
  const image = await Pdf.renderPage(info.id, 0, 612 * 2);
  return { info, image };
});

const zoom = signal(1);

function Page() {
  return (
    <If when={doc()} else={<Text>{String(doc.error() ?? 'Loading')}</Text>}>
      {(loaded) => {
        const page = (): PageGeometry => ({
          docId: loaded().info.id,
          index: 0,
          widthPt: 612,
          heightPt: 792,
          scale: zoom(),
        });
        return (
          <View
            testID="page-1"
            style={{ width: 612 * zoom(), height: 792 * zoom(), backgroundColor: '#ffffff' }}
          >
            <Image
              src={loaded().image}
              class="absolute inset-0"
              style={{ width: 612 * zoom(), height: 792 * zoom() }}
            />
            <View class="absolute inset-0" style={{ pointerEvents: 'box-none' }}>
              <AnnotationLayer page={page} />
            </View>
          </View>
        );
      }}
    </If>
  );
}

function Harness() {
  return (
    <View class="flex-1 bg-neutral-200 p-4 gap-2">
      <View class="flex-row gap-3">
        <View testID="toggle-visible" onPress={() => annotationsVisible.update((on) => !on)}>
          <Text>{annotationsVisible() ? 'visible' : 'hidden'}</Text>
        </View>
        <View testID="zoom" onPress={() => zoom.update((value) => (value === 1 ? 1.2 : 1))}>
          <Text>zoom</Text>
        </View>
        <Text testID="has-annotations">{hasAnnotations() ? 'has' : 'none'}</Text>
      </View>
      <Page />
      <Toast />
    </View>
  );
}

mount(() => (
  <Window id="main" title="Annotations" defaultSize={{ width: 800, height: 900 }}>
    {Harness}
  </Window>
));
