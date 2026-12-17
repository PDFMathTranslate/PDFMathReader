import process from 'process';
import { keymap, mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import {
  adjustCrop,
  openCropDialog,
  pageCrop,
  resetCrop,
  toggleTrimMargins,
} from '../src/reader/crop';
import { readingDirection, setReadingDirection } from '../src/reader/mode';
import { pinchReader, ReaderView } from '../src/reader/ReaderView';
import { loadSavedPreferences } from '../src/settings/preferences';
import { currentDocument, currentPage, openFromLibrary, pageScale, stepPage } from '../src/session';
import { samplePdf } from './sample-pdf';

/** The reader alone over a twelve-page document, with View › Page Crop and View › Layout bound
 * to keys as the menus would call them: ⌘⇧T Trim Margins, ⌘⇧K Adjust Crop…, ⌘⇧X / ⌘⇧Y Crop More
 * Horizontally / Vertically, ⌘⇧R Reset Crop, ⌘⇧H / ⌘⇧V horizontal / vertical layout, ⌥→ / ⌥← next
 * and previous page; ⌘⇧P, ⌘⇧M and ⌘⇧E start, widen by 25% and end a pinch at `PINCH_POINT`. Saved preferences load first, as at
 * launch. The status line tells the page, the direction and the crop. Entry of
 * `reader-crop.test.tsx`. */

const opened = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  await loadSavedPreferences();
  const info = await Pdf.importBytes(
    'crop.pdf',
    samplePdf(
      Array.from({ length: 12 }, (_, page) =>
        Array.from({ length: 30 }, (_, line) => `Page ${page + 1} line ${line + 1}.`),
      ),
    ),
  );
  await openFromLibrary(info.id);
  return info.id;
});

keymap.bind('mod+shift+t', toggleTrimMargins);
keymap.bind('mod+shift+k', openCropDialog);
keymap.bind('mod+shift+x', () => adjustCrop('x', 1));
keymap.bind('mod+shift+y', () => adjustCrop('y', 1));
keymap.bind('mod+shift+r', resetCrop);
keymap.bind('mod+shift+h', () => setReadingDirection('horizontal'));
keymap.bind('mod+shift+v', () => setReadingDirection('vertical'));
/** Where the harness's pinch happens, in page-area points. */
const PINCH_POINT = { x: 500, y: 300 };
keymap.bind('mod+shift+p', () => pinchReader({ position: PINCH_POINT, delta: 0, phase: 'start' }));
keymap.bind('mod+shift+m', () =>
  pinchReader({ position: PINCH_POINT, delta: 0.25, phase: 'move' }),
);
keymap.bind('mod+shift+e', () => pinchReader({ position: PINCH_POINT, delta: 0, phase: 'end' }));
keymap.bind('alt+right', () => stepPage(1));
keymap.bind('alt+left', () => stepPage(-1));

const share = (value: number) => value.toFixed(3);

function Harness() {
  return (
    <View testID="app" class="flex-1">
      <If when={currentDocument()}>{(doc) => <ReaderView doc={doc} />}</If>
      <Text testID="status" class="absolute bottom-1 left-1 text-xs">
        {`${opened() ? 'open' : 'loading'} page ${currentPage() + 1} ${readingDirection()} crop ${share(
          pageCrop().left,
        )} ${share(pageCrop().right)} ${share(pageCrop().top)} ${share(pageCrop().bottom)} scale ${pageScale().toFixed(4)}`}
      </Text>
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1280, height: 860 }}>
    <Harness />
  </Window>
));
