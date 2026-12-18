import process from 'process';
import { mount, resource, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { nativeAnnotatedPdf } from './native-annotated-sample';

/** Electron's PDF annotation import end to end: opens a PDF with another reader's highlights and
 * note, opens it again, deletes one and opens it again, exports it with its annotations and opens
 * the export. The status line is the outcome as JSON. Entry of `annotation-import.test.tsx`. */

type Item = Record<string, unknown>;

const read = async (id: string) => JSON.parse(await Pdf.annotations(id)) as Item[];
const brief = (items: Item[]) =>
  items.map((item) => [item.page, item.kind, item.text || item.comment, item.author]);
const comparable = (items: Item[]) =>
  JSON.stringify(
    items
      .map(({ nativeRef: _ref, ...rest }) => rest)
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  );

const outcome = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const bytes = nativeAnnotatedPdf();
  const info = await Pdf.importBytes('native.pdf', bytes);
  const first = await read(info.id);
  const kept = new TextDecoder('latin1').decode(await Pdf.documentBytes(info.id));
  const again = await Pdf.importBytes('native.pdf', bytes);
  const reopened = (await read(again.id)).length;
  await Pdf.saveAnnotations(info.id, JSON.stringify(first.slice(1)));
  await Pdf.importBytes('native.pdf', bytes);
  const afterDelete = await read(info.id);
  const exported = await Pdf.writeAnnotatedPdf(info.id, 'native.pdf');
  const back = await Pdf.importOpenedPath(exported);
  const roundTrip = await read(back.id);
  return JSON.stringify({
    first: brief(first),
    dates: first.map((item) => [item.createdAt, item.dateUnknown]),
    colors: first.map((item) => item.color),
    rect: (first[0].rects as Item[])[0],
    keptClean: !/Highlight|\/Text/.test(kept) && /Link/.test(kept),
    sameId: again.id === info.id,
    reopened,
    afterDelete: brief(afterDelete),
    exportedName: exported.split('/').pop(),
    newDocument: back.id !== info.id,
    roundTrip: comparable(roundTrip) === comparable(afterDelete),
    transfer: await Pdf.transferQuickLinks(info.id),
  });
});

mount(() => (
  <Window id="main" defaultSize={{ width: 800, height: 600 }}>
    <View testID="app" class="flex-1">
      <Text testID="status">{outcome() ?? 'loading'}</Text>
    </View>
  </Window>
));
