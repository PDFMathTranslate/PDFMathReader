import process from 'process';
import { keymap, mount, resource, Storage, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { fitMode, pagesPerRow } from '../src/reader/mode';
import { ReaderView } from '../src/reader/ReaderView';
import {
  currentDocument,
  currentPage,
  fitHeight,
  fitWidth,
  goToPage,
  jumpToPage,
  openFromLibrary,
  openPaths,
  pageScale,
  setPagesPerRow,
  sidebarVisible,
  stepPage,
  zoom,
  zoomBy,
  ZOOM_STEP,
} from '../src/session';
import { samplePdf } from './sample-pdf';
import { Toast } from '../src/shell/Toast';
import { loadSavedPreferences } from '../src/settings/preferences';

/** The reader alone over a twelve-page document (or the PDF at storage `path`, with the saved `preferences` loaded first; with storage
 * `mixed`, page 3 is Letter landscape and page 5 half as wide), with the View
 * menu's layout shortcuts bound as `App.tsx` binds them: ⌘1/⌘2/⌘3 pages per row, ⌘9 Fit Height,
 * ⌘0 Fit Width, ⌘+ and ⌘- zoom; ⌘↓/⌘↑ Last/First Page and ⌥↓/⌥↑ Next/Previous Page glide; ⌘G
 * goes to page 2 at once; ⌘B shows or hides the sidebar; a dropped PDF opens in place of it. The status line tells the page, the layout and the scale. Entry of
 * `reader-layout.test.tsx` and of the reader's macOS screenshots. */

const opened = resource(async () => {
  await loadSavedPreferences();
  Pdf.configure(process.dataDir, process.cacheDir);
  const path = await Storage.getItem('path');
  const mixed = await Storage.getItem('mixed');
  const info = path
    ? await Pdf.importPath(path)
    : await Pdf.importBytes(
        'rows.pdf',
        samplePdf(
          Array.from({ length: 12 }, (_, page) =>
            Array.from({ length: 30 }, (_, line) => `Page ${page + 1} line ${line + 1}.`),
          ),
          mixed
            ? Array.from({ length: 12 }, (_, page): [number, number] =>
                page === 2 ? [792, 612] : page === 4 ? [306, 792] : [612, 792],
              )
            : [],
        ),
      );
  await openFromLibrary(info.id);
  return info.id;
});

keymap.bind('mod+1', () => setPagesPerRow(1));
keymap.bind('mod+2', () => setPagesPerRow(2));
keymap.bind('mod+3', () => setPagesPerRow(4));
keymap.bind('mod+9', fitHeight);
keymap.bind('mod+0', fitWidth);
keymap.bind('mod+plus', () => zoomBy(ZOOM_STEP));
keymap.bind('mod+minus', () => zoomBy(-ZOOM_STEP));
keymap.bind('mod+down', () => jumpToPage((currentDocument()?.pages.length ?? 1) - 1));
keymap.bind('mod+up', () => jumpToPage(0));
keymap.bind('alt+down', () => stepPage(1));
keymap.bind('alt+up', () => stepPage(-1));
keymap.bind('mod+g', () => goToPage(1));
keymap.bind('mod+b', () => sidebarVisible.update((shown) => !shown));
keymap.bind('mod+j', () => jumpToPage(2));
keymap.bind('mod+k', () => jumpToPage(4));

function Harness() {
  return (
    <View testID="app" class="flex-1" onFileDrop={(event) => void openPaths(event.uris)}>
      <If when={currentDocument()}>{(doc) => <ReaderView doc={doc} />}</If>
      <Text testID="status" class="absolute bottom-1 left-1 text-xs">
        {`${opened() ? 'open' : 'loading'} page ${currentPage() + 1} rows ${pagesPerRow()} fit ${
          zoom() === null ? fitMode() : 'none'
        } scale ${pageScale().toFixed(4)}`}
      </Text>
      <Toast />
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1280, height: 860 }}>
    <Harness />
  </Window>
));
