import { mount, Scroll, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { startBackend } from '../src/backend';
import type { PageGeometry } from '../src/reader/types';
import { setCurrentPage } from '../src/translation/scheduler';
import { showTranslations } from '../src/translation/state';
import { TranslationLayer } from '../src/translation/TranslationLayer';

/** Ten Letter-sized pages of one document, each with the translation layer
 * over a blank page, and buttons that stand in for the reader's scrolling
 * and its ⌘R toggle. Entry of `translation.test.tsx`. */
const PAGES: PageGeometry[] = Array.from({ length: 10 }, (_, index) => ({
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

function Harness() {
  return (
    <View class="flex-1">
      <View class="flex-row gap-2">
        <Button id="current-0" onPress={() => setCurrentPage(0)} />
        <Button id="current-9" onPress={() => setCurrentPage(9)} />
        <Button id="toggle" onPress={() => showTranslations.update((shown) => !shown)} />
      </View>
      <Scroll class="flex-1" contentClass="gap-2">
        {PAGES.map((page) => (
          <View testID={`page-${page.index + 1}`} style={{ width: 306, height: 396 }}>
            <TranslationLayer page={() => page} />
          </View>
        ))}
      </Scroll>
    </View>
  );
}

setCurrentPage(0);
void startBackend();
mount(() => (
  <Window id="main" title="Translation layer" defaultSize={{ width: 800, height: 900 }}>
    {Harness}
  </Window>
));
