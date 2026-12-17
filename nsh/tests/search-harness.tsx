import process from 'process';
import { Image, mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import type { PageGeometry } from '../src/reader/types';
import { SearchBar } from '../src/search/SearchBar';
import { SearchLayer } from '../src/search/SearchLayer';
import { searchOpen } from '../src/session';
import { showTranslations } from '../src/translation/state';
import { samplePdf } from './sample-pdf';

/** Two pages of a generated paper at half scale, each with the search
 * layer over it, and the search bar. Entry of `search.test.tsx`. */
const PAGES = [
  [
    'Synthetic control methods for comparative case studies',
    '',
    'The estimator compares the treated unit with a weighted com-',
    'bination of control units chosen to match the treated unit.',
    '',
    `Generated ${Date.now()}`,
  ],
  ['Inference uses placebo tests on each control unit in turn.', 'Nothing else here.'],
];
const SCALE = 0.5;

const doc = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes('search.pdf', samplePdf(PAGES));
  const images = await Promise.all(
    info.pages.map((_, index) => Pdf.renderPage(info.id, index, 612)),
  );
  return { info, images };
});

showTranslations.set(false);
searchOpen.set(true);

function Harness() {
  return (
    <If when={doc()} else={<Text>{String(doc.error() ?? 'Loading')}</Text>}>
      {(loaded) => (
        <View class="flex-1 bg-neutral-200">
          <View class="flex-row" style={{ gap: 8, padding: 8, paddingTop: 220 }}>
            <Each of={loaded().images} key={(image) => image}>
              {(image, index) => {
                const page = (): PageGeometry => ({
                  docId: loaded().info.id,
                  index: index(),
                  widthPt: 612,
                  heightPt: 792,
                  scale: SCALE,
                });
                return (
                  <View
                    testID={`page-${index() + 1}`}
                    style={{ width: 612 * SCALE, height: 792 * SCALE, backgroundColor: '#fff' }}
                  >
                    <Image
                      src={image()}
                      class="absolute inset-0"
                      style={{ width: 612 * SCALE, height: 792 * SCALE }}
                    />
                    <View class="absolute inset-0" style={{ pointerEvents: 'box-none' }}>
                      <SearchLayer page={page} />
                    </View>
                  </View>
                );
              }}
            </Each>
          </View>
          <SearchBar doc={() => loaded().info} />
        </View>
      )}
    </If>
  );
}

mount(() => (
  <Window id="main" title="Search" defaultSize={{ width: 760, height: 660 }}>
    {Harness}
  </Window>
));
