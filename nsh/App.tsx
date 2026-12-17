import process from 'process';
import { effect, keymap, mount, Text, untracked, View } from 'nsh';
import { Application, Menu, Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { errorMessage, startBackend } from './src/backend';
import { canRedo, canUndo, redoEdit, sweepHistoryDocuments, undoEdit } from './src/gallery/edits';
import { loadTargetLanguage } from './src/languages';
import { loadLibrary } from './src/library';
import { LibraryView } from './src/LibraryView';
import { toggleViewMode, viewMode } from './src/reader/mode';
import { ReaderView } from './src/reader/ReaderView';
import { galleryCommands } from './src/gallery/GalleryView';
import { focusSearchField } from './src/search/SearchBar';
import { SettingsPanel } from './src/settings/SettingsPanel';
import { KEYS } from './src/settings/shortcuts';
import {
  activeTab,
  closeDocument,
  closeOtherTabs,
  closeTab,
  currentDocument,
  fitWidth,
  newTab,
  notice,
  openFromPicker,
  openPaths,
  reopenClosedTab,
  searchOpen,
  selectAdjacentTab,
  selectTabAt,
  settingsOpen,
  showLibrary,
  sidebarVisible,
  tabs,
  zoomBy,
  ZOOM_STEP,
} from './src/session';
import { t } from './src/shell/strings';
import { Toolbar } from './src/shell/Toolbar';
import { tabText } from './src/tabs/strings';
import { showTranslations } from './src/translation/state';

function setUp() {
  try {
    Pdf.configure(process.dataDir, process.cacheDir);
  } catch (error) {
    notice.set(errorMessage(error));
  }
  void loadLibrary().then(sweepHistoryDocuments);
  void loadTargetLanguage();
  void startBackend();
  Application.on('openFiles', ({ paths }) => void openPaths(paths));
}

/** Close Document (⌘W), as the Electron app does it: a tab's document goes back to the start page
 * (remembered for Reopen Closed Tab), or the tab closes when another tab shows a document; a start
 * page closes its tab, and the app quits when no other tab shows a document. Open settings close
 * first, as Electron's settings window does. */
function closeCommand() {
  if (untracked(settingsOpen)) {
    settingsOpen.set(false);
    return;
  }
  const tab = untracked(activeTab);
  const others = untracked(tabs).filter((other) => other !== tab);
  const othersReading = others.some((other) => untracked(other.document) !== null);
  if (othersReading) closeTab(tab);
  else if (untracked(tab.document)) closeDocument();
  else Application.quit();
}

/** Find (⌘F): opens the search bar, or puts the focus back in its field when it is open. */
function findCommand() {
  if (untracked(searchOpen)) focusSearchField();
  else searchOpen.set(true);
}

/** The Edit menu. In the page gallery (while the settings, whose fields edit text, are closed) its
 * items act on pages: undo and redo page edits, select all, copy, paste, duplicate and delete;
 * elsewhere they are the system's, for text fields. */
function editItems() {
  const doc = currentDocument();
  const pages = galleryCommands();
  if (!doc || !pages || viewMode() !== 'gallery' || settingsOpen())
    return [
      { role: 'undo', label: t('undo') },
      { role: 'redo', label: t('redo') },
      { type: 'separator' },
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      { role: 'selectAll' },
    ] as const;
  return [
    {
      label: t('undo'),
      shortcut: KEYS.undo,
      disabled: !canUndo(doc.id),
      onSelect: () => void undoEdit(untracked(activeTab), doc),
    },
    {
      label: t('redo'),
      shortcut: KEYS.redo,
      disabled: !canRedo(doc.id),
      onSelect: () => void redoEdit(untracked(activeTab), doc),
    },
    { type: 'separator' },
    {
      label: t('copy'),
      shortcut: KEYS.copy,
      disabled: !pages.hasSelection(),
      onSelect: pages.copy,
    },
    { label: t('paste'), shortcut: KEYS.paste, disabled: !pages.canPaste(), onSelect: pages.paste },
    {
      label: t('duplicate'),
      shortcut: KEYS.duplicate,
      disabled: !pages.hasSelection(),
      onSelect: pages.duplicate,
    },
    { label: t('delete'), disabled: !pages.hasSelection(), onSelect: pages.remove },
    { label: t('selectAll'), shortcut: KEYS.selectAll, onSelect: pages.selectAll },
  ] as const;
}

function applicationMenu() {
  const reading = currentDocument() !== null;
  const several = tabs().length > 1;
  Menu.setApplicationMenu([
    {
      label: t('file'),
      submenu: [
        { label: tabText('newTab'), shortcut: KEYS.newTab, onSelect: () => void newTab() },
        {
          label: tabText('reopenClosedTab'),
          shortcut: KEYS.reopenClosedTab,
          onSelect: reopenClosedTab,
        },
        { label: t('open'), shortcut: KEYS.open, onSelect: () => void openFromPicker() },
        { label: t('library'), shortcut: KEYS.library, onSelect: showLibrary },
        { type: 'separator' },
        { label: tabText('closeDocument'), shortcut: KEYS.closeDocument, onSelect: closeCommand },
        { type: 'separator' },
        {
          label: t('preferences'),
          shortcut: KEYS.settings,
          onSelect: () => settingsOpen.update((open) => !open),
        },
      ],
    },
    {
      label: t('edit'),
      submenu: [...editItems()],
    },
    {
      label: t('view'),
      submenu: [
        {
          label: t('toggleSidebar'),
          shortcut: KEYS.toggleSidebar,
          disabled: !reading,
          checked: sidebarVisible(),
          onSelect: () => sidebarVisible.update((shown) => !shown),
        },
        {
          label: t('showTranslation'),
          shortcut: KEYS.showTranslation,
          disabled: !reading,
          checked: showTranslations(),
          onSelect: () => showTranslations.update((shown) => !shown),
        },
        {
          label: t('find'),
          shortcut: KEYS.find,
          disabled: !reading,
          onSelect: findCommand,
        },
        {
          label: tabText('pageGallery'),
          disabled: !reading,
          checked: viewMode() === 'gallery',
          onSelect: toggleViewMode,
        },
        { type: 'separator' },
        { label: t('zoomIn'), shortcut: KEYS.zoomIn, onSelect: () => zoomBy(ZOOM_STEP) },
        { label: t('zoomOut'), shortcut: KEYS.zoomOut, onSelect: () => zoomBy(-ZOOM_STEP) },
        { label: t('actualSize'), shortcut: KEYS.fitWidth, onSelect: fitWidth },
      ],
    },
    {
      label: tabText('window'),
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        {
          label: tabText('showPreviousTab'),
          shortcut: KEYS.previousTab,
          disabled: !several,
          onSelect: () => selectAdjacentTab(-1),
        },
        {
          label: tabText('showNextTab'),
          shortcut: KEYS.nextTab,
          disabled: !several,
          onSelect: () => selectAdjacentTab(1),
        },
        { type: 'separator' },
        {
          label: tabText('closeOtherTabs'),
          disabled: !several,
          onSelect: () => closeOtherTabs(activeTab()),
        },
      ],
    },
  ]);
}

/** ⌘1 to ⌘8 show that tab, ⌘9 the last one, as in Safari and Finder. The Electron app gives
 * ⌘1, ⌘2 and ⌘3 to pages per row and ⌘9 to Fit Height, views this reader does not have yet; when
 * they come, these keys go to them. */
function bindTabNumbers() {
  for (let number = 1; number <= 9; number += 1)
    keymap.bind(`mod+${number}`, () => selectTabAt(number === 9 ? Infinity : number - 1));
}

/** The active tab's content: its document, or its start page. A tab switch makes it again, so each
 * tab's reader starts where that tab was left. */
function TabContent() {
  return (
    <Each of={[activeTab()]} key={(tab) => tab.id}>
      {() => (
        <If when={currentDocument()} else={<LibraryView />}>
          {(doc) => <ReaderView doc={doc} />}
        </If>
      )}
    </Each>
  );
}

function App() {
  effect(applicationMenu);
  bindTabNumbers();
  return (
    <View testID="app" class="flex-1" onFileDrop={(event) => void openPaths(event.uris)}>
      <TabContent />
      <Toolbar />
      <If when={settingsOpen()}>
        <SettingsPanel />
      </If>
      <If when={notice()}>
        {(text) => (
          <View
            role="alert"
            onPress={() => notice.set(null)}
            class="absolute bottom-4 left-4 right-4 rounded-md bg-destructive px-4 py-3"
          >
            <Text class="text-sm text-white">{text()}</Text>
          </View>
        )}
      </If>
    </View>
  );
}

setUp();
mount(() => (
  <Window
    id="main"
    title="PDFMathReader"
    defaultSize={{ width: 1280, height: 860 }}
    minSize={{ width: 640, height: 420 }}
    titleBar={{ style: 'hidden', height: 64, controlsOffset: { x: 18, y: 24 } }}
    backdrop="sidebar"
    restoreBounds
  >
    {App}
  </Window>
));
