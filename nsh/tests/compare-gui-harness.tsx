import process from 'process';
import { mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { connectBackend } from '../src/backend';
import { ReaderView } from '../src/reader/ReaderView';
import { currentDocument, openPaths } from '../src/session';
import { preferences, setPreference } from '../src/settings/preferences';
import { registerParagraphDecorator } from '../src/translation/decorators';
import { openCompare } from '../src/translation/compare';
import { TranslationProgressRing } from '../src/translation/ProgressRing';
import { openTranslationStatus } from '../src/translation/status';
import { CompareView } from '../src/translation/CompareView';
import { openQuickGlossary, TranslationDialogs } from '../src/translation/TranslationDialogs';
import { translationPercent, translationQueue } from '../src/translation/scheduler';

/** The reader over a dropped PDF (`.shots/ref/abadie.pdf` in the steps) with the translation layer, connected for this
 * launch to `.shots/stub-backend.mjs` on 127.0.0.1:5299 (which answers `/api/translate` with
 * `[译] <text>`), the toolbar's progress ring large, buttons for comparison mode, and the
 * translation dialogs (Compare, Quick Glossary, Translation Status) with buttons that open them. Entry of
 * the translation workflow's macOS screenshots. */
const opened = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  connectBackend('http://127.0.0.1:5299', 't'.repeat(48));
  return true;
});

/** Shows the decorator hook's spans: the first word of each paragraph in blue. */
registerParagraphDecorator((runs) => {
  const text = runs.map((run) => run.text).join('');
  const cut = text.indexOf(' ', 5);
  return cut > 0
    ? [{ text: text.slice(0, cut), color: '#0a64d8' }, { text: text.slice(cut) }]
    : runs;
});

function Button(props: { id: string; onPress: () => void }) {
  return (
    <View testID={props.id} onPress={props.onPress} class="rounded bg-neutral-200 px-2 py-1">
      <Text>{props.id}</Text>
    </View>
  );
}

function Harness() {
  return (
    <View testID="app" class="flex-1" onFileDrop={(event) => void openPaths(event.uris)}>
      <View class="flex-row items-center gap-2 p-2">
        <Button id="comparison" onPress={() => setPreference('interactionMode', 'comparison')} />
        <Button id="reading" onPress={() => setPreference('interactionMode', 'reading')} />
        <Button id="full" onPress={() => setPreference('translationMode', 'full')} />
        <Button
          id="compare"
          onPress={() => {
            setPreference('translationCompareEnabled', true);
            openCompare();
          }}
        />
        <Button
          id="gaps"
          onPress={() =>
            setPreference('optimizeParagraphGaps', !preferences().optimizeParagraphGaps)
          }
        />
        <Button id="glossary" onPress={() => openQuickGlossary('synthetic control')} />
        <Button
          id="status-dialog"
          onPress={() => openTranslationStatus(currentDocument()?.id ?? '', 'abadie.pdf')}
        />
        <TranslationProgressRing size={28} />
        <Text testID="status" class="text-xs">
          {`${opened() && currentDocument() ? 'open' : 'loading'} percent:${translationPercent() ?? 'idle'} pages:${
            translationQueue().length
          }`}
        </Text>
      </View>
      <View class="flex-1">
        <If when={currentDocument()}>{(doc) => <ReaderView doc={doc} />}</If>
      </View>
      <CompareView />
      <TranslationDialogs />
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1100, height: 900 }}>
    <Harness />
  </Window>
));
