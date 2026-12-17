import process from 'process';
import { Image, mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { contentsOutline, generateContents } from '../src/aids/contents';
import { OriginalEmphasisLayer } from '../src/aids/OriginalEmphasisLayer';
import { DEFAULT_READING_AIDS } from '../src/aids/options';
import type { PageGeometry } from '../src/reader/types';
import { DEFAULT_PREFERENCES, preferences } from '../src/settings/preferences';
import { aidsPaper, aidsPdf } from './aids-pdf';

/** The second page of a generated paper with the reading aids' original-page layer over it,
 * every original-page aid on, and the contents generated for it listed below. Entry of
 * `aids.test.tsx`. */
const SCALE = 0.8;

preferences.set({
  ...DEFAULT_PREFERENCES,
  readingAids: {
    ...DEFAULT_READING_AIDS,
    emphasizeTopicSentences: true,
    emphasizeInformation: true,
    bionicReading: 'fixed',
  },
});

const doc = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes(`aids-${Date.now()}.pdf`, aidsPdf(aidsPaper()));
  const image = await Pdf.renderPage(info.id, 1, 1024);
  await generateContents(info, []);
  return { info, image };
});

function Harness() {
  return (
    <If when={doc()} else={<Text>Loading</Text>}>
      {(loaded) => {
        const page = (): PageGeometry => ({
          docId: loaded().info.id,
          index: 1,
          widthPt: 612,
          heightPt: 792,
          scale: SCALE,
        });
        return (
          <View testID="aids-ready" style={{ flex: 1, backgroundColor: '#ffffff' }}>
            <View style={{ width: 612 * SCALE, height: 792 * SCALE }}>
              <Image
                src={loaded().image}
                class="absolute inset-0"
                style={{ width: 612 * SCALE, height: 792 * SCALE }}
              />
              <OriginalEmphasisLayer page={page} />
            </View>
            <Each of={contentsOutline(loaded().info.id, [])}>
              {(item) => (
                <Text testID="aids-contents-entry">{`${item().depth}|${item().page}|${item().label}`}</Text>
              )}
            </Each>
          </View>
        );
      }}
    </If>
  );
}

mount(() => (
  <Window id="main" title="Reading aids" defaultSize={{ width: 540, height: 760 }}>
    <Harness />
  </Window>
));
