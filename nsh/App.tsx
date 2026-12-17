import process from 'process';
import { createMotion, effect, mount, Text, untracked, View } from 'nsh';
import { Application, Menu, Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { errorMessage, startBackend } from './src/backend';
import { canRedo, canUndo, redoEdit, sweepHistoryDocuments, undoEdit } from './src/gallery/edits';
import { loadTargetLanguage } from './src/languages';
import { loadLibrary } from './src/library';
import { LibraryView } from './src/LibraryView';
import {
  fitHeight,
  fitMode,
  fitWidth,
  PAGES_PER_ROW,
  type PagesPerRow,
  pagesPerRow,
  setPagesPerRow,
  toggleViewMode,
  viewMode,
} from './src/reader/mode';
import { ReaderView } from './src/reader/ReaderView';
import { galleryCommands } from './src/gallery/GalleryView';
import { focusSearchField } from './src/search/SearchBar';
import { closeSettings, SettingsPanel, toggleSettings } from './src/settings/SettingsPanel';
import { appGlassMenu, GlassMenu, liquidGlass } from './src/ui-glass';
import { KEYS } from './src/settings/shortcuts';
import {
  activeTab,
  closeDocument,
  closeOtherTabs,
  closeTab,
  currentDocument,
  newTab,
  notice,
  openFromPicker,
  openPaths,
  reopenClosedTab,
  searchOpen,
  selectAdjacentTab,
  settingsOpen,
  showLibrary,
  sidebarVisible,
  type Tab,
  tabs,
  zoom,
  zoomBy,
  ZOOM_STEP,
} from './src/session';
import type { PdfInfo } from 'pdf-native';
import {
  announceSidebarEntrance,
  changeTabs,
  DOCUMENT_CLOSE_MS,
  DOCUMENT_CURVE,
  DOCUMENT_OPEN_MS,
  slow,
  toggleSidebar,
} from './src/shell/motion';
import { colors, glass, solid } from './src/shell/theme';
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
  Application.on('openFiles', ({ paths }) => void openPaths(paths, true));
}

/** Close Document (⌘W), as the Electron app does it: a tab's document goes back to the start page
 * (remembered for Reopen Closed Tab), or the tab closes when another tab shows a document; a start
 * page closes its tab, and the app quits when no other tab shows a document. Open settings close
 * first, as Electron's settings window does. */
function closeCommand() {
  if (untracked(settingsOpen)) {
    closeSettings();
    return;
  }
  const tab = untracked(activeTab);
  const others = untracked(tabs).filter((other) => other !== tab);
  const othersReading = others.some((other) => untracked(other.document) !== null);
  if (othersReading) changeTabs(() => closeTab(tab));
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

/** The menu bar, built from what the window shows. It is handed to the system after the reactive
 * run that built it, since setting the menu updates state of its own. */
function applicationMenu() {
  const template = menuTemplate();
  pendingMenu = template;
  queueMicrotask(() => {
    if (pendingMenu === template) Menu.setApplicationMenu(template);
  });
}

let pendingMenu: ReturnType<typeof menuTemplate> | null = null;

function menuTemplate() {
  const reading = currentDocument() !== null;
  const several = tabs().length > 1;
  return [
    {
      label: t('file'),
      submenu: [
        {
          label: tabText('newTab'),
          shortcut: KEYS.newTab,
          onSelect: () => changeTabs(() => newTab()),
        },
        {
          label: tabText('reopenClosedTab'),
          shortcut: KEYS.reopenClosedTab,
          onSelect: () => changeTabs(reopenClosedTab),
        },
        { label: t('open'), shortcut: KEYS.open, onSelect: () => void openFromPicker() },
        { label: t('library'), shortcut: KEYS.library, onSelect: showLibrary },
        { type: 'separator' },
        { label: tabText('closeDocument'), shortcut: KEYS.closeDocument, onSelect: closeCommand },
        { type: 'separator' },
        {
          label: t('preferences'),
          shortcut: KEYS.settings,
          onSelect: toggleSettings,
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
          onSelect: toggleSidebar,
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
        {
          label: t('actualSize'),
          shortcut: KEYS.fitWidth,
          disabled: !reading,
          checked: reading && zoom() === null && fitMode() === 'width',
          onSelect: fitWidth,
        },
        {
          label: t('fitHeight'),
          shortcut: KEYS.fitHeight,
          disabled: !reading,
          checked: reading && zoom() === null && fitMode() === 'height',
          onSelect: fitHeight,
        },
        { type: 'separator' },
        { label: t('pagesPerRow'), disabled: true },
        ...PAGES_PER_ROW.map((count) => ({
          label: t(PER_ROW_LABEL[count]),
          shortcut: PER_ROW_KEY[count],
          disabled: !reading,
          checked: reading && pagesPerRow() === count,
          onSelect: () => setPagesPerRow(count),
        })),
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
          onSelect: () => changeTabs(() => closeOtherTabs(untracked(activeTab))),
        },
      ],
    },
  ] as Parameters<typeof Menu.setApplicationMenu>[0];
}

/** Electron's View › Pages per Row: One Side ⌘1, Two Sides ⌘2, Quad Side ⌘3. Tabs keep only
 * Control-Tab and Control-Shift-Tab, as in Electron, so ⌘1 to ⌘9 no longer pick a tab. */
const PER_ROW_LABEL = { 1: 'oneSide', 2: 'twoSides', 4: 'quadSide' } as const;
const PER_ROW_KEY: Record<PagesPerRow, string> = {
  1: KEYS.onePage,
  2: KEYS.twoPages,
  4: KEYS.fourPages,
};

/** What the window showed last: the tab, and its document or none for the start page. */
let shown: { tab: number; doc: string | null } | null = null;

/** Whether the content being made opens a document in the tab that showed its start page, or goes
 * back to the start page from a document. A tab switch is neither: Electron's tabs are windows,
 * and changing them moves nothing. */
function sceneChange(tab: Tab, doc: string | null): 'open' | 'close' | null {
  const before = shown;
  shown = { tab: tab.id, doc };
  if (!before || before.tab !== tab.id) return null;
  if (!before.doc && doc) return 'open';
  if (before.doc && !doc) return 'close';
  return null;
}

/** The reader, coming in as Electron opens a document: over 360 ms on its document curve, the
 * pages grow from 97 % and fade in while the sidebar slides in from the left. */
function ReaderScene(props: { tab: Tab; doc: () => PdfInfo }) {
  const opening = sceneChange(props.tab, untracked(props.doc).id) === 'open';
  if (opening) announceSidebarEntrance('document');
  const motion = createMotion(
    opening
      ? {
          initial: { opacity: 0, scale: 0.97 },
          enter: {
            duration: slow(DOCUMENT_OPEN_MS),
            keyframes: {
              opacity: [{ value: 0, easing: DOCUMENT_CURVE }, 1],
              scale: [{ value: 0.97, easing: DOCUMENT_CURVE }, 1],
            },
          },
        }
      : {},
  );
  return (
    <View testID="reader-scene" class="flex-1" style={motion.style}>
      <ReaderView doc={props.doc} />
    </View>
  );
}

/** The start page, fading back in over Electron's 300 ms when the tab's document closes. */
function LibraryScene(props: { tab: Tab }) {
  const closing = sceneChange(props.tab, null) === 'close';
  const motion = createMotion(
    closing
      ? {
          initial: { opacity: 0 },
          enter: {
            duration: slow(DOCUMENT_CLOSE_MS),
            keyframes: { opacity: [{ value: 0, easing: 'easeInOut' }, 1] },
          },
        }
      : {},
  );
  return (
    <View testID="library-scene" class="flex-1" style={motion.style}>
      <LibraryView />
    </View>
  );
}

/** The active tab's content: its document, or its start page. A tab switch makes it again, so each
 * tab's reader starts where that tab was left. */
function TabContent() {
  return (
    <Each of={[activeTab()]} key={(tab) => tab.id}>
      {(tab) => (
        <If when={currentDocument()} else={<LibraryScene tab={tab()} />}>
          {(doc) => <ReaderScene tab={tab()} doc={doc} />}
        </If>
      )}
    </Each>
  );
}

function App() {
  effect(applicationMenu);
  return (
    <View
      testID="app"
      class="flex-1"
      style={{ backgroundColor: liquidGlass() ? 'transparent' : solid.chrome }}
      onFileDrop={(event) => void openPaths(event.uris)}
    >
      <TabContent />
      <Toolbar />
      <If when={settingsOpen()}>
        <SettingsPanel />
      </If>
      <GlassMenu menu={appGlassMenu} />
      <If when={notice()}>
        {(text) => (
          <View
            role="alert"
            onPress={() => notice.set(null)}
            class="absolute bottom-4 left-4 right-4 px-4 py-3"
            style={{
              borderRadius: 20,
              borderWidth: 1,
              ...(liquidGlass()
                ? {
                    borderColor: glass.rim,
                    backgroundColor: 'transparent',
                    glassEffect: 'regular',
                    glassTintColor: glass.fill,
                    backdropFilter: 'blur(24px) saturate(140%)',
                    boxShadow: `inset 0 1px 0 ${glass.rim}, ${glass.bannerShadow}`,
                  }
                : {
                    borderColor: solid.border,
                    backgroundColor: solid.surface,
                    boxShadow: solid.shadow,
                  }),
            }}
          >
            <Text class="text-sm" style={{ color: colors.text }}>
              {text()}
            </Text>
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
