import process from 'process';
import { mount, resource, Text, untracked, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import {
  addAnnotation,
  annotations,
  annotationsSaved,
  loadAnnotations,
  removeAnnotation,
} from '../src/annotations/state';
import { errorMessage, startBackend } from '../src/backend';
import { library, loadLibrary, RECENT_PREFIX, setPinned } from '../src/library';
import { restoreSession, saveSession } from '../src/navigation/restore';
import { storedQuickLinks, storeQuickLinks } from '../src/navigation/quick-links';
import { currentDocument, goToPage, notice, openFromLibrary, readingView } from '../src/session';
import { ReaderView } from '../src/reader/ReaderView';
import { loadSavedPreferences, preferences, setPreference } from '../src/settings/preferences';
import { key, setShortcut } from '../src/settings/shortcuts';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Opens the first of Electron's recent documents in the data directory `PMR_USER_DATA`, reports
 * what it found as JSON, then changes a little of everything. `scripts/shared-storage-live.mjs`
 * writes that directory with Electron's own stores and reads it back with them. */
const outcome = resource(async () => {
  if (!process.dataDir) return '{"skipped":true}';
  try {
    Pdf.configure(process.dataDir, process.cacheDir);
    await loadSavedPreferences();
    await loadLibrary();
    await restoreSession();
    await startBackend();
    const entry = untracked(library)[0];
    await openFromLibrary(entry.id);
    const doc = untracked(currentDocument)!;
    await loadAnnotations(doc.id);
    await wait(500);
    const found = {
      listed: entry.id.startsWith(RECENT_PREFIX),
      pinned: entry.pinned === true,
      pages: doc.pages.length,
      page: untracked(readingView)?.page,
      newTab: key('new-tab'),
      language: untracked(preferences).targetLanguage,
      annotations: untracked(annotations).items.map((item) => [item.id, item.page]),
      quickLinks: (await storedQuickLinks(doc.id)).map((link) => [link.id, link.origin.page]),
    };
    const added = addAnnotation(doc.id, {
      page: 1,
      text: 'From NSH',
      color: '#00FF00',
      rects: [{ x: 20, y: 60, width: 100, height: 12 }],
    });
    removeAnnotation('electron-b');
    await annotationsSaved();
    const links = await storedQuickLinks(doc.id);
    const box = { x: 1, y: 2, width: 3, height: 4 };
    await storeQuickLinks(doc.id, [
      ...links,
      { id: 'nsh-link', origin: { page: 0, box }, result: { page: 2, box } },
    ]);
    setPreference('targetLanguage', 'Japanese');
    setShortcut('search', 'mod+shift+f');
    await setPinned(doc.id, false);
    goToPage(0);
    await wait(1500);
    await saveSession();
    await wait(1500);
    return JSON.stringify({ found, added: added.id, notice: untracked(notice) });
  } catch (error) {
    return JSON.stringify({ error: errorMessage(error) });
  }
});

mount(() => (
  <Window id="main" defaultSize={{ width: 800, height: 600 }}>
    <View testID="app" class="flex-1">
      <If when={currentDocument()}>{(doc) => <ReaderView doc={doc} />}</If>
      <Text testID="status">{outcome() ?? 'loading'}</Text>
    </View>
  </Window>
));
