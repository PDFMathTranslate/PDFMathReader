import process from 'process';
import { effect, mount, Text, View } from 'nsh';
import { Application, Menu, Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { errorMessage, startBackend } from './src/backend';
import { loadTargetLanguage } from './src/languages';
import { loadLibrary } from './src/library';
import { LibraryView } from './src/LibraryView';
import { ReaderView } from './src/reader/ReaderView';
import { SettingsPanel } from './src/settings/SettingsPanel';
import {
  closeDocument,
  currentDocument,
  fitWidth,
  notice,
  openFromPicker,
  openPaths,
  searchOpen,
  settingsOpen,
  sidebarVisible,
  zoomBy,
  ZOOM_STEP,
} from './src/session';
import { t } from './src/shell/strings';
import { Toolbar } from './src/shell/Toolbar';
import { showTranslations } from './src/translation/state';

function setUp() {
  try {
    Pdf.configure(process.dataDir, process.cacheDir);
  } catch (error) {
    notice.set(errorMessage(error));
  }
  void loadLibrary();
  void loadTargetLanguage();
  void startBackend();
  Application.on('openFiles', ({ paths }) => void openPaths(paths));
}

function applicationMenu() {
  const reading = currentDocument() !== null;
  Menu.setApplicationMenu([
    {
      label: t('file'),
      submenu: [
        { label: t('open'), shortcut: 'mod+o', onSelect: () => void openFromPicker() },
        { label: t('library'), shortcut: 'mod+shift+l', onSelect: closeDocument },
        { type: 'separator' },
        {
          label: t('preferences'),
          shortcut: 'mod+,',
          onSelect: () => settingsOpen.update((open) => !open),
        },
      ],
    },
    {
      label: t('view'),
      submenu: [
        {
          label: t('toggleSidebar'),
          shortcut: 'mod+b',
          disabled: !reading,
          checked: sidebarVisible(),
          onSelect: () => sidebarVisible.update((shown) => !shown),
        },
        {
          label: t('showTranslation'),
          shortcut: 'mod+r',
          disabled: !reading,
          checked: showTranslations(),
          onSelect: () => showTranslations.update((shown) => !shown),
        },
        {
          label: t('find'),
          shortcut: 'mod+f',
          disabled: !reading,
          onSelect: () => searchOpen.set(true),
        },
        { type: 'separator' },
        { label: t('zoomIn'), shortcut: 'mod+plus', onSelect: () => zoomBy(ZOOM_STEP) },
        { label: t('zoomOut'), shortcut: 'mod+minus', onSelect: () => zoomBy(-ZOOM_STEP) },
        { label: t('actualSize'), shortcut: 'mod+0', onSelect: fitWidth },
      ],
    },
  ]);
}

function App() {
  effect(applicationMenu);
  return (
    <View testID="app" class="flex-1" onFileDrop={(event) => void openPaths(event.uris)}>
      <If when={currentDocument()} else={<LibraryView />}>
        {(doc) => <ReaderView doc={doc} />}
      </If>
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
