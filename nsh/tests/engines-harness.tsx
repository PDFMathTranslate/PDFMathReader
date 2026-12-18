import process from 'process';
import { Image, keymap, mount, resource, signal, Storage, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { BACKEND_OVERRIDE_KEY, startBackend } from '../src/backend';
import type { PageGeometry } from '../src/reader/types';
import { loadSavedPreferences, preferences, setPreference } from '../src/settings/preferences';
import { activeEngine, engineAvailability, installEngine } from '../src/translation/engines';
import { kernelFailure } from '../src/translation/kernelFailure';
import { MathPageLayer } from '../src/translation/MathPageLayer';
import { copyHoveredParagraph } from '../src/translation/commands';
import { pageJob, setCurrentPage } from '../src/translation/scheduler';
import { showTranslations } from '../src/translation/state';
import { TranslationLayer } from '../src/translation/TranslationLayer';
import { targetLanguage } from '../src/languages';
import { samplePdf } from './sample-pdf';

/** Page 1 of a generated paper with both translation layers over it, as the
 * reader stacks them, and buttons that choose the kernel and the service.
 * Entry of `engines.test.tsx` (headless, stubbed backend) and of the GUI run
 * against the real backend in the VM, where `service-stub` points the
 * OpenAI-compatible service at `backend/engines-smoke.mjs --stub-port 5288`. */
const LINES = [
  'Synthetic control methods for comparative case studies.',
  'We estimate the effect of a tobacco control program on cigarette sales.',
  'The synthetic control is a weighted average of the control states.',
  'Its pre-treatment fit is close for every predictor of the outcome.',
  'Placebo runs on the control states give the distribution of the effect.',
];

const doc = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes('paper.pdf', samplePdf([LINES]));
  const image = await Pdf.renderPage(info.id, 0, 612 * 2);
  return { info, image };
});

/** ⌘C copies the paragraph or kernel block under the pointer, as the app's Edit › Copy does. */
keymap.bind('mod+c', () => void copyHoveredParagraph());

function Button(props: { id: string; onPress: () => void }) {
  return (
    <View testID={props.id} onPress={props.onPress} class="px-2 py-1 bg-white rounded">
      <Text>{props.id}</Text>
    </View>
  );
}

function Status(props: { page: () => PageGeometry | null }) {
  const engines = () =>
    Object.values(engineAvailability().engines)
      .map((engine) => `${engine!.id}=${engine!.available ? 'yes' : 'no'}`)
      .join(' ');
  const job = () => {
    const page = props.page();
    return page ? pageJob(page.docId, page.index, page.heightPt, targetLanguage()) : null;
  };
  const math = () => {
    const state = job()?.state();
    if (!state) return '-';
    if (state.math)
      return `math:${state.math.paragraphs.length}:${state.math.cached ? 'hit' : 'miss'}`;
    if (state.error) return `error:${state.error}`;
    if (state.progress !== undefined) return `progress:${Math.round(state.progress * 100)}`;
    return 'waiting';
  };
  return (
    <View class="gap-1">
      <Text testID="engines">{`checked=${engineAvailability().checked} ${engines()}`}</Text>
      <Text testID="active">{`active=${activeEngine()} chosen=${preferences().engine}`}</Text>
      <Text testID="installing">{`installing=${engineAvailability().installing ?? '-'}`}</Text>
      <Text testID="engine-error">{`error=${engineAvailability().error ?? '-'}`}</Text>
      <Text testID="kernel-failure">
        {`failure=${kernelFailure() ? `${kernelFailure()!.engine}:${kernelFailure()!.message}` : '-'}`}
      </Text>
      <Text testID="math">{math()}</Text>
      <Text testID="backend">{`backend=${source()}`}</Text>
    </View>
  );
}

function Harness() {
  const page = (): PageGeometry | null => {
    const loaded = doc();
    return loaded
      ? { docId: loaded.info.id, index: 0, widthPt: 612, heightPt: 792, scale: 0.75 }
      : null;
  };
  return (
    <View class="flex-1 bg-neutral-200 p-3 gap-2">
      <View class="flex-row gap-2 flex-wrap">
        <Button id="engine-inspector" onPress={() => setPreference('engine', 'pdf_inspector')} />
        <Button id="engine-fast" onPress={() => setPreference('engine', 'pdf_math_fast')} />
        <Button id="engine-precise" onPress={() => setPreference('engine', 'pdf_math_precise')} />
        <Button
          id="service-stub"
          onPress={() => {
            const stub = { key: 'stub', model: 'stub', baseUrl: 'http://127.0.0.1:5288/v1' };
            setPreference('kernelOpenAI', {
              pdf_inspector: stub,
              pdf_math_fast: stub,
              pdf_math_precise: stub,
            });
            setPreference('kernelServices', {
              pdf_inspector: 'openai',
              pdf_math_fast: 'openai',
              pdf_math_precise: 'openai',
            });
          }}
        />
        <Button id="install-precise" onPress={() => void installEngine('pdf_math_precise')} />
        <Button id="toggle" onPress={() => showTranslations.update((shown) => !shown)} />
        <Button
          id="mode-comparison"
          onPress={() => setPreference('interactionMode', 'comparison')}
        />
      </View>
      <Status page={page} />
      <If when={page()} else={<Text>{String(doc.error() ?? 'Loading')}</Text>}>
        {(geometry) => (
          <View testID="page-1" style={{ width: 459, height: 594, backgroundColor: '#ffffff' }}>
            <Image
              src={doc()!.image}
              class="absolute inset-0"
              style={{ width: 459, height: 594 }}
            />
            <MathPageLayer page={geometry} />
            <TranslationLayer page={geometry} />
          </View>
        )}
      </If>
    </View>
  );
}

/** In the VM, `engines-smoke.mjs --stub-port 5288 --data-dir …` runs a backend
 * whose kernels are installed; connect to it when it answers. */
const source = signal('-');

async function connect(): Promise<void> {
  if (await Storage.getItem(BACKEND_OVERRIDE_KEY)) source.set('override');
  else {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const response = await fetch('http://127.0.0.1:5288/pmr-backend', {
        signal: controller.signal,
      });
      if (response.ok) {
        await Storage.setItem(BACKEND_OVERRIDE_KEY, await response.text());
        source.set('published');
      } else source.set('spawned');
    } catch {
      source.set('spawned');
    } finally {
      clearTimeout(timer);
    }
  }
  await loadSavedPreferences();
  await startBackend();
}

setCurrentPage(0);
void connect();
mount(() => (
  <Window id="main" title="Translation kernels" defaultSize={{ width: 760, height: 900 }}>
    {Harness}
  </Window>
));
