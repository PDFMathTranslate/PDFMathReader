import process from 'process';
import { effect, keymap, mount, Text, View } from 'nsh';
import { Application, Menu, Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { errorMessage, startBackend } from './src/backend';
import { loadTargetLanguage } from './src/languages';
import { loadLibrary } from './src/library';
import { LibraryView } from './src/LibraryView';
import { toggleViewMode, viewMode } from './src/reader/mode';
import { ReaderView } from './src/reader/ReaderView';
import { SettingsPanel } from './src/settings/SettingsPanel';
import {
  activeTab,
  closeActive,
  closeOtherTabs,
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
  TAB_BAR_HEIGHT,
  tabBarVisible,
  tabs,
  zoomBy,
  ZOOM_STEP,
} from './src/session';
import { t } from './src/shell/strings';
import { fills } from './src/shell/theme';
import { Toolbar } from './src/shell/Toolbar';
import { tabText } from './src/tabs/strings';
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
  const several = tabs().length > 1;
  Menu.setApplicationMenu([
    {
      label: t('file'),
      submenu: [
        { label: tabText('newTab'), shortcut: 'mod+t', onSelect: () => void newTab() },
        {
          label: tabText('reopenClosedTab'),
          shortcut: 'mod+shift+t',
          onSelect: reopenClosedTab,
        },
        { label: t('open'), shortcut: 'mod+o', onSelect: () => void openFromPicker() },
        { label: t('library'), shortcut: 'mod+shift+l', onSelect: showLibrary },
        { type: 'separator' },
        {
          label: tabText('closeDocument'),
          shortcut: 'mod+w',
          disabled: !reading && !several,
          onSelect: closeActive,
        },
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
        {
          label: tabText('pageGallery'),
          disabled: !reading,
          checked: viewMode() === 'gallery',
          onSelect: toggleViewMode,
        },
        { type: 'separator' },
        { label: t('zoomIn'), shortcut: 'mod+plus', onSelect: () => zoomBy(ZOOM_STEP) },
        { label: t('zoomOut'), shortcut: 'mod+minus', onSelect: () => zoomBy(-ZOOM_STEP) },
        { label: t('actualSize'), shortcut: 'mod+0', onSelect: fitWidth },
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
          shortcut: 'ctrl+shift+tab',
          disabled: !several,
          onSelect: () => selectAdjacentTab(-1),
        },
        {
          label: tabText('showNextTab'),
          shortcut: 'ctrl+tab',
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

/** ⌘1 to ⌘8 show that tab, ⌘9 the last one, as in Safari and Finder. */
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
        <If
          when={currentDocument()}
          else={
            <View class="flex-1" style={{ paddingTop: tabBarVisible() ? TAB_BAR_HEIGHT : 0 }}>
              <If when={tabBarVisible()}>
                <View
                  class="absolute left-0 right-0 top-0"
                  style={{ height: TAB_BAR_HEIGHT, backgroundColor: fills.pageArea }}
                />
              </If>
              <LibraryView />
            </View>
          }
        >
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
