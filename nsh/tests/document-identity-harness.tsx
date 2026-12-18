import process from 'process';
import { mount, resource, Storage, Text, untracked, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf, type PdfInfo } from 'pdf-native';
import { firstId, lineage } from '../src/document-lineage';
import { editDocument } from '../src/gallery/edits';
import { library, remember, setPinned } from '../src/library';
import { DOCUMENT_VIEWS_KEY, restoreSession } from '../src/navigation/restore';
import { annotationKey } from '../src/navigation/quick-links';
import {
  activeTab,
  activateWindow,
  liveWindow,
  moveTabToNewWindow,
  newTab,
  openFromLibrary,
  savedDocumentView,
  tabs,
  windowTabs,
} from '../src/session';
import { dismissalKey, dismissedFor } from '../src/translation/kernelFailure';
import { documentTranslationStatus, translationStatuses } from '../src/translation/status';
import { samplePdf } from './sample-pdf';

/** A page edit keeps the recent document, and opening a document shown in another window goes
 * there. Imports `edited` (three pages, pinned, read on page 3, half translated, saved under its
 * id as an earlier build saved them) and `other`, turns `edited`'s pages around, then opens it
 * again from a window that does not show it. The status line is the outcome as JSON. Entry of
 * `document-identity.test.tsx`. */

const outcome = resource(async () => {
  Pdf.configure(process.dataDir, process.cacheDir);
  const seed = String(Date.now());
  const edited = await Pdf.importBytes(
    'edited.pdf',
    samplePdf([1, 2, 3].map((page) => [`Page ${page}`, `Seed ${seed}`])),
  );
  const other = await Pdf.importBytes('other.pdf', samplePdf([[`Other ${seed}`]]));
  await remember(edited);
  await remember(other);
  await setPinned(edited.id, true);
  await Storage.setItem(
    DOCUMENT_VIEWS_KEY,
    JSON.stringify({ [edited.id]: { view: { page: 2, offsetX: 0, offsetY: 0.25 }, zoom: 1.5 } }),
  );
  await restoreSession();
  translationStatuses.set({
    [edited.id]: {
      totalPages: 3,
      completedPages: 2,
      partialPages: 0,
      failedPages: 0,
      engine: 'fast',
      language: 'zh-CN',
      updatedAt: 1,
    } as never,
  });
  await openFromLibrary(edited.id);
  const tab = untracked(activeTab);
  const pages = [2, 1, 0].map((page) => ({
    doc: edited.id,
    page,
    turns: 0,
    size: edited.pages[page],
  }));
  const before = library().find((entry) => entry.id === edited.id)!;
  await editDocument(tab, edited, pages, [0], [0]);
  const after = tab.document() as PdfInfo;
  const entries = library();
  const entry = entries.find((item) => item.id === after.id);
  const edit = {
    newId: after.id !== edited.id,
    oldListed: entries.some((item) => item.id === edited.id),
    position: entries.findIndex((item) => item.id === after.id),
    pinned: entry?.pinned === true,
    openedAtKept: entry?.openedAt === before.openedAt,
    sourcePath: entry?.sourcePath ?? null,
    viewPage: savedDocumentView(after.id)?.view.page ?? null,
    zoom: savedDocumentView(after.id)?.zoom ?? null,
    statusCompleted: documentTranslationStatus(after.id)?.completedPages ?? null,
    annotationKey: (await annotationKey(after.id)) === edited.id,
    firstId: firstId(after.id) === edited.id,
    lineage: lineage(after.id).length,
    dismissal: dismissalKey(after.id) === dismissalKey(edited.id),
    dismissedOld: dismissedFor(after.id, [`translation-error-dismissed:${edited.id}`]),
    dismissedNew: dismissedFor(edited.id, [`translation-error-dismissed:${after.id}`]),
    dismissedOther: dismissedFor(after.id, [`translation-error-dismissed:${other.id}`]),
  };
  newTab(other);
  const windowId = moveTabToNewWindow(tab)!;
  newTab(null);
  const tabCount = tabs().length;
  await openFromLibrary(after.id);
  const focus = {
    live: liveWindow() === windowId,
    shown: activeTab().document()?.id === after.id,
    mainTabs: windowTabs('main')?.tabs.length === tabCount,
  };
  activateWindow('main');
  await openFromLibrary(other.id);
  return JSON.stringify({ edit, focus, back: liveWindow() === 'main' });
});

mount(() => (
  <Window id="main" defaultSize={{ width: 800, height: 600 }}>
    <View testID="app" class="flex-1">
      <Text testID="status">{outcome() ?? 'loading'}</Text>
    </View>
  </Window>
));
