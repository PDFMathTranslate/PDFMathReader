import process from 'process';
import { Image, mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { AnnotationLayer } from '../src/annotations/AnnotationLayer';
import { annotations } from '../src/annotations/state';
import { startBackend } from '../src/backend';
import type { PageGeometry } from '../src/reader/types';
import { setCurrentPage } from '../src/translation/scheduler';
import { showTranslations } from '../src/translation/state';
import { TranslationLayer } from '../src/translation/TranslationLayer';
import { samplePdf } from './sample-pdf';

/** Page 1 of a generated paper at scale 1 with a translated paragraph (from
 * the test's stub backend) over the middle of it, and the annotation layer
 * on top. Entry of the translated-text tests in `annotations.test.tsx`. */
const LINES = Array.from({ length: 36 }, (_, index) => `Line ${index + 1} about the estimator.`);

const doc = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes('paper.pdf', samplePdf([[...LINES, `Seed ${Date.now()}`]]));
  const image = await Pdf.renderPage(info.id, 0, 612 * 2);
  return { info, image };
});

function Page() {
  return (
    <If when={doc()} else={<Text>{String(doc.error() ?? 'Loading')}</Text>}>
      {(loaded) => {
        const page = (): PageGeometry => ({
          docId: loaded().info.id,
          index: 0,
          widthPt: 612,
          heightPt: 792,
          scale: 1,
        });
        return (
          <View testID="page-1" style={{ width: 612, height: 792, backgroundColor: '#ffffff' }}>
            <Image
              src={loaded().image}
              class="absolute inset-0"
              style={{ width: 612, height: 792 }}
            />
            <TranslationLayer page={page} />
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
        <View testID="toggle" onPress={() => showTranslations.update((shown) => !shown)}>
          <Text>{showTranslations() ? 'translated' : 'original'}</Text>
        </View>
        <Text testID="origins">
          {annotations()
            .items.map((item) => `${item.origin}:${item.blockId ?? '-'}:${item.language ?? '-'}`)
            .join(',') || 'none'}
        </Text>
      </View>
      <Page />
    </View>
  );
}

setCurrentPage(0);
void startBackend();
mount(() => (
  <Window id="main" title="Translated text" defaultSize={{ width: 800, height: 900 }}>
    {Harness}
  </Window>
));
