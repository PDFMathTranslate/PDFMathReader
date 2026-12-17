import { mount, resource, Scroll, Storage, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { startBackend } from '../src/backend';
import type { PageGeometry } from '../src/reader/types';
import { preferences, setPreference } from '../src/settings/preferences';
import { copyHoveredParagraph } from '../src/translation/commands';
import {
  resumeTasks,
  setCurrentPage,
  stopAllTasks,
  translateAllPages,
  translationPercent,
  translationQueue,
} from '../src/translation/scheduler';
import { TranslationLayer } from '../src/translation/TranslationLayer';

/** Letter-sized pages of one ten-page document, `shown` of them (storage `shown`, 10 unless
 * given) with the translation layer over a blank page, and buttons for the translation
 * workflow's settings and commands. A status line tells the queue. Entry of
 * `compare.test.tsx`. */
const PAGES = (count: number): PageGeometry[] =>
  Array.from({ length: count }, (_, index) => ({
    docId: 'doc0123456789abc',
    index,
    widthPt: 612,
    heightPt: 792,
    scale: 0.5,
  }));

function Button(props: { id: string; onPress: () => void }) {
  return (
    <View testID={props.id} onPress={props.onPress} class="px-2 py-1">
      <Text>{props.id}</Text>
    </View>
  );
}

const setup = resource(async () => {
  const shown = Number((await Storage.getItem('shown')) ?? '10');
  const mode = await Storage.getItem('mode');
  if (mode) setPreference('translationMode', mode as 'full' | 'reading' | 'reading-ahead');
  if ((await Storage.getItem('skipReferences')) === '1') setPreference('skipReferences', true);
  if ((await Storage.getItem('comparison')) === '1') setPreference('interactionMode', 'comparison');
  if ((await Storage.getItem('continuation')) === '1')
    setPreference('paragraphContinuationDetection', true);
  setCurrentPage(0);
  void startBackend();
  return PAGES(shown);
});

function Harness() {
  return (
    <View class="flex-1">
      <View class="flex-row flex-wrap gap-2">
        <Button id="comparison" onPress={() => setPreference('interactionMode', 'comparison')} />
        <Button id="reading" onPress={() => setPreference('interactionMode', 'reading')} />
        <Button id="all-pages" onPress={translateAllPages} />
        <Button id="stop" onPress={stopAllTasks} />
        <Button id="resume" onPress={resumeTasks} />
        <Button id="copy" onPress={() => void copyHoveredParagraph()} />
      </View>
      <Text testID="status">
        {`mode:${preferences().interactionMode} percent:${translationPercent() ?? 'idle'} queue:${translationQueue()
          .map((page) => `${page.index + 1}=${page.status}`)
          .join(',')}`}
      </Text>
      <Scroll class="flex-1" contentClass="gap-2">
        <Each of={setup() ?? []} key="index">
          {(page) => (
            <View testID={`page-${page().index + 1}`} style={{ width: 306, height: 396 }}>
              <TranslationLayer page={page} />
            </View>
          )}
        </Each>
      </Scroll>
    </View>
  );
}

mount(() => (
  <Window id="main" title="Translation workflow" defaultSize={{ width: 800, height: 900 }}>
    {Harness}
  </Window>
));
