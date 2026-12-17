import process from 'process';
import { mount, resource, Storage, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { ReaderView } from '../src/reader/ReaderView';
import { currentDocument, openFromLibrary } from '../src/session';
import { preferences, setPreference } from '../src/settings/preferences';
import { samplePdf } from './sample-pdf';

/** The reader over three pages (storage `pages`) of five lines each (the rest of each page blank), with a button
 * that turns Optimize Paragraph Gaps on and off. Entry of `compare-gaps.test.tsx`. */
const opened = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const count = Number((await Storage.getItem('pages')) ?? '3');
  const info = await Pdf.importBytes(
    'gaps.pdf',
    samplePdf(
      Array.from({ length: count }, (_, page) =>
        Array.from({ length: 5 }, (_, line) => `Page ${page + 1} line ${line + 1}.`),
      ),
    ),
  );
  await openFromLibrary(info.id);
  return info.id;
});

function Harness() {
  return (
    <View testID="app" class="flex-1">
      <View
        testID="toggle-gaps"
        class="px-2 py-1"
        onPress={() => setPreference('optimizeParagraphGaps', !preferences().optimizeParagraphGaps)}
      >
        <Text>{`gaps ${preferences().optimizeParagraphGaps ? 'on' : 'off'} ${opened() ? 'open' : 'loading'}`}</Text>
      </View>
      <View class="flex-1">
        <If when={currentDocument()}>{(doc) => <ReaderView doc={doc} />}</If>
      </View>
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1000, height: 860 }}>
    <Harness />
  </Window>
));
