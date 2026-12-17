import process from 'process';
import { mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { startBackend } from '../src/backend';
import { currentDocument, openFromLibrary } from '../src/session';
import {
  customServiceKeys,
  preferences,
  setPreference,
  useCustomService,
} from '../src/settings/preferences';
import { compareLeft, compareOpen, openCompare } from '../src/translation/compare';
import { CompareView } from '../src/translation/CompareView';
import { openQuickGlossary, TranslationDialogs } from '../src/translation/TranslationDialogs';
import { openTranslationStatus } from '../src/translation/status';
import { TranslationLayer } from '../src/translation/TranslationLayer';
import { samplePdf } from './sample-pdf';

/** A three-page document opened through the session, with the translation workflow's dialogs
 * (Quick Glossary, Translation Status, Compare Translations) and buttons that open them, a
 * custom service, and the first page's translation layer. The status line tells the stored
 * glossaries and the chosen service. Entry of `compare.test.tsx`'s dialog cases. */
const opened = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes(
    'dialogs.pdf',
    samplePdf([['First page.'], ['Second page.'], ['Third page.']]),
  );
  await openFromLibrary(info.id);
  void startBackend();
  return info.id;
});

function Button(props: { id: string; onPress: () => void }) {
  return (
    <View testID={props.id} onPress={props.onPress} class="px-2 py-1">
      <Text>{props.id}</Text>
    </View>
  );
}

function addCustomService() {
  setPreference('customServices', [
    {
      id: 'custom-0a1b2c3d4e5f',
      name: 'Lab',
      baseUrl: 'https://llm.example/v1',
      model: 'lab-model',
    },
  ]);
  customServiceKeys.set({ 'custom-0a1b2c3d4e5f': 'sk-lab' });
  useCustomService('custom-0a1b2c3d4e5f');
}

function Harness() {
  const page = () => {
    const doc = currentDocument();
    return doc
      ? {
          docId: doc.id,
          index: 0,
          widthPt: doc.pages[0].width,
          heightPt: doc.pages[0].height,
          scale: 0.5,
        }
      : null;
  };
  return (
    <View class="flex-1">
      <View class="flex-row flex-wrap gap-2">
        <Button id="glossary" onPress={() => openQuickGlossary('  Treatment   effect ')} />
        <Button
          id="status"
          onPress={() => openTranslationStatus(currentDocument()?.id ?? '', 'dialogs.pdf')}
        />
        <Button id="status-unknown" onPress={() => openTranslationStatus('unknown', 'other.pdf')} />
        <Button
          id="compare"
          onPress={() => {
            setPreference('translationCompareEnabled', true);
            openCompare();
          }}
        />
        <Button id="custom" onPress={addCustomService} />
      </View>
      <Text testID="state">
        {`opened:${opened() ? 'yes' : 'no'} compare:${compareOpen()}/${compareLeft()?.engine}:${compareLeft()?.service} service:${preferences().service}/${preferences().customService} glossaries:${JSON.stringify(
          preferences().glossaries.map((library) => ({
            name: library.name,
            enabled: library.enabled,
            entries: library.entries,
          })),
        )}`}
      </Text>
      <If when={page()}>
        {(geometry) => (
          <View testID="reader-page" style={{ width: 306, height: 396 }}>
            <TranslationLayer page={geometry} />
          </View>
        )}
      </If>
      <CompareView />
      <TranslationDialogs />
    </View>
  );
}

mount(() => (
  <Window id="main" title="Translation dialogs" defaultSize={{ width: 1000, height: 800 }}>
    {Harness}
  </Window>
));
