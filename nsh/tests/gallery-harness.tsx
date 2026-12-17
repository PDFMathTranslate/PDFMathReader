import process from 'process';
import { mount, resource, Storage, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { editing } from '../src/gallery/edits';
import { GalleryView } from '../src/gallery/GalleryView';
import { library } from '../src/library';
import { viewMode } from '../src/reader/mode';
import { currentDocument, currentPage, openFromLibrary } from '../src/session';
import { appGlassMenu, GlassMenu } from '../src/ui-glass';
import { samplePdf } from './sample-pdf';

/** The page gallery over a generated five-page document whose pages read `Page 1` to `Page 5`,
 * with a highlight on page 1. `seed` in storage names the document. The status line tells
 * the open document's page labels, which pages carry annotations, the view mode, the reader
 * page, whether the library still lists the first id and whether an edit is still saving (the
 * gallery takes no edit command until it is idle). Entry of `gallery.test.tsx`. */

const opened = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const seed = (await Storage.getItem('seed')) ?? String(Date.now());
  const pages = [1, 2, 3, 4, 5].map((page) => [`Page ${page}`, `Seed ${seed}`]);
  const info = await Pdf.importBytes('gallery.pdf', samplePdf(pages));
  await Pdf.saveAnnotations(
    info.id,
    JSON.stringify([
      {
        id: 'note-1',
        page: 0,
        kind: 'highlight',
        origin: 'source',
        text: 'Page 1',
        comment: '',
        color: '#FFFF00',
        rects: [{ x: 72, y: 40, width: 40, height: 12 }],
        createdAt: '2026-12-17T00:00:00.000Z',
        modifiedAt: '2026-12-17T00:00:00.000Z',
      },
    ]),
  );
  await openFromLibrary(info.id);
  viewMode.set('gallery');
  return info.id;
});

const described = resource(
  () => currentDocument()?.id,
  async (id) => {
    const count = currentDocument()?.pages.length ?? 0;
    const labels: string[] = [];
    for (let index = 0; index < count; index++) {
      const text = await Pdf.pageText(id, index);
      labels.push(/Page (\d+)/.exec(text.text)?.[1] ?? '?');
    }
    const notes = (JSON.parse(await Pdf.annotations(id)) as { id: string; page: number }[]).map(
      (note) => `${note.id === 'note-1' ? 'kept' : 'copy'}@${note.page + 1}`,
    );
    return `order ${labels.join(',')} notes ${notes.join(',') || 'none'}`;
  },
);

function Harness() {
  return (
    <View testID="app" class="flex-1">
      <Text testID="status">
        {`${described() ?? 'loading'} mode ${viewMode()} page ${currentPage() + 1} first ${
          library().some((entry) => entry.id === opened()) ? 'listed' : 'gone'
        } edit ${editing() ? 'saving' : 'idle'}`}
      </Text>
      <If when={currentDocument()}>
        {(doc) => (
          <If when={viewMode() === 'gallery'} else={<Text>reading</Text>}>
            <GalleryView doc={doc} />
          </If>
        )}
      </If>
      <GlassMenu menu={appGlassMenu} />
    </View>
  );
}

mount(() => (
  <Window id="main" defaultSize={{ width: 1000, height: 900 }}>
    <Harness />
  </Window>
));
