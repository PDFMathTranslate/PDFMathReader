import process from 'process';
import { Image, mount, signal, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { coverNumbers } from '../src/translation/MathPageLayer';
import { SCANNED_SOURCE, scannedTranslatedPdf } from './scanned-pdf';

/** A kernel page of a scanned document drawn plain and with Show translations over the original
 * (`Pdf.coverTranslatedPage`), side by side, and what the cover made of a page with no scan.
 * Entry of `cover.test.tsx`. */
const shown = signal<{ plain: string; covered: string } | null>(null);
const status = signal('working');

async function run() {
  try {
    Pdf.configure(process.dataDir, process.cacheDir);
    const page = await Pdf.importTranslatedPage(scannedTranslatedPdf());
    const boxes = coverNumbers([
      {
        id: 'p0',
        page: 1,
        text: 'Original text',
        translation: 'Translated paragraph over the scan',
        sourceBox: SCANNED_SOURCE,
        fontSize: 13,
      },
    ]);
    const covered = await Pdf.coverTranslatedPage(page.id, boxes);
    const again = await Pdf.coverTranslatedPage(page.id, boxes);
    const textOnly = await Pdf.importTranslatedPage(scannedTranslatedPdf(false));
    const untouched = await Pdf.coverTranslatedPage(textOnly.id, boxes);
    shown.set({
      plain: await Pdf.renderPage(page.id, 0, 600),
      covered: await Pdf.renderPage(covered, 0, 600),
    });
    status.set(
      `covered=${covered !== page.id} stable=${again === covered} text-only-kept=${untouched === textOnly.id}`,
    );
  } catch (error) {
    status.set(`error ${error instanceof Error ? error.message : String(error)}`);
  }
}

void run();
mount(() => (
  <Window id="main" title="Cover" defaultSize={{ width: 760, height: 360 }}>
    <View class="flex-1 p-4" style={{ gap: 10, backgroundColor: '#ffffff' }}>
      <Text testID="status">{status()}</Text>
      <If when={shown()}>
        {(pair) => (
          <View class="flex-row" style={{ gap: 16 }}>
            <Image testID="plain" src={pair().plain} style={{ width: 330, height: 220 }} />
            <Image testID="covered" src={pair().covered} style={{ width: 330, height: 220 }} />
          </View>
        )}
      </If>
    </View>
  </Window>
));
