import process from 'process';
import { mount, Scroll, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { isTopicSentence } from '../src/aids/topicClassifier';
import { backendState, startBackend } from '../src/backend';
import '../src/documents/autoAlign';
import { currentDocument, openFromLibrary } from '../src/session';
import { loadSavedPreferences, preferences } from '../src/settings/preferences';
import { KernelOptionsSection } from '../src/settings/sections/KernelOptionsSection';
import { kernelFailure, reportKernelFailure } from '../src/translation/kernelFailure';
import { KernelToolbarItems } from '../src/translation/KernelToolbarItems';
import { samplePdf } from './sample-pdf';

void loadSavedPreferences().then(() => startBackend());

/** A Letter document whose second page is 500 pt wide (same byte offsets as `samplePdf`). */
function mixedWidths(): Uint8Array {
  const text = new TextDecoder().decode(samplePdf([['One.'], ['Two.'], ['Three.']]));
  let seen = 0;
  return new TextEncoder().encode(
    text.replace(/\/MediaBox \[0 0 612 792\]/g, (box) =>
      ++seen === 2 ? '/MediaBox [0 0 500 792]' : box,
    ),
  );
}

async function openMixed(): Promise<void> {
  Pdf.configure(process.dataDir, process.cacheDir);
  const info = await Pdf.importBytes('mixed.pdf', mixedWidths());
  await openFromLibrary(info.id);
}

/** The round-5 Electron preferences in one window: the kernel's Mode settings, the toolbar kernel
 * group, a topic-sentence judgment, and a button that opens a document of mixed page widths.
 * A state line tells the stored options, dismissals, widths and judgment. Entry of
 * `compare-prefs.test.tsx`. */
mount(() => (
  <Window id="main" title="Preferences" defaultSize={{ width: 800, height: 900 }}>
    {() => (
      <Scroll class="flex-1" contentClass="p-4 gap-3">
        <Text testID="state">
          {`options:${JSON.stringify(preferences().kernelAdvancedOptions.pdf_math_fast ?? {})} dismissed:${preferences().translationErrorDismissals.join(',')} failure:${kernelFailure() ? 'yes' : 'no'} topic:${backendState().status === 'ready' ? isTopicSentence('Cats sleep. They purr.', 'Cats sleep.') : 'wait'} widths:${(currentDocument()?.pages ?? []).map((page) => Math.round(page.width)).join(',')}`}
        </Text>
        <View class="flex-row" style={{ gap: 8 }}>
          <View
            testID="fail"
            onPress={() => reportKernelFailure('pdf_math_fast', 'Kernel crashed', 'doc-1')}
          >
            <Text>fail</Text>
          </View>
          <View testID="open-mixed" onPress={() => void openMixed()}>
            <Text>open</Text>
          </View>
          <KernelToolbarItems />
        </View>
        <KernelOptionsSection />
      </Scroll>
    )}
  </Window>
));
