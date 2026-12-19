import process from 'process';
import { createMotion, effect, keymap, mount, Text, untracked, View } from 'nsh';
import { Application, focusedWindow, Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import type { PdfInfo } from 'pdf-native';
import { errorMessage, startBackend } from './src/backend';
import { startDisplay } from './src/aids/display';
import { resumeCompanionSharing } from './src/companion/companion';
import './src/companion/documents';
import './src/documents/autoAlign';
import { sweepHistoryDocuments } from './src/gallery/edits';
import { loadTargetLanguage } from './src/languages';
import { followSharedData } from './src/settings/apply';
import { loadLibrary } from './src/library';
import { LibraryView } from './src/LibraryView';
import { restoreSession } from './src/navigation/restore';
import { APP_VERSION } from './src/settings/pages/AboutPage';
import { startUpdates } from './src/updates/app-updates';
import { ReaderView } from './src/reader/ReaderView';
import { SettingsPanel, SettingsWindow } from './src/settings/SettingsPanel';
import { uiDirection } from './src/i18n/languages';
import { appGlassMenu, GlassMenu, liquidGlass, windowFill, windowMaterial } from './src/ui-glass';
import {
  activeTab,
  currentDocument,
  mainWindowReopened,
  notice,
  openPaths,
  openWindows,
  searchOpen,
  settingsOpen,
  type Tab,
  windowClosed,
} from './src/session';
import { immersiveHeaderHidden } from './src/navigation/immersive';
import { applicationMenu, mainWindowOpen } from './src/shell/menu';
import {
  announceSidebarEntrance,
  DOCUMENT_CLOSE_MS,
  DOCUMENT_CURVE,
  DOCUMENT_OPEN_MS,
  slow,
} from './src/shell/motion';
import { refreshPdfApplications } from './src/shell/open-with';
import { colors, glass, solid } from './src/shell/theme';
import { Toast } from './src/shell/Toast';
import { Toolbar } from './src/shell/Toolbar';
import { DeveloperWindow } from './src/developer/DeveloperWindow';
import { TranslationDialogs } from './src/translation/TranslationDialogs';
import {
  DOCUMENT_WINDOW,
  setWindowContent,
  windowFocused,
  windowTitle,
  WindowContent,
} from './src/shell/windows';

function setUp() {
  startDisplay();
  try {
    Pdf.configure(process.dataDir, process.cacheDir);
  } catch (error) {
    notice.set(errorMessage(error));
  }
  void loadLibrary().then(restoreSession).then(sweepHistoryDocuments);
  void startUpdates(APP_VERSION);
  void loadTargetLanguage();
  followSharedData();
  void startBackend().then(resumeCompanionSharing);
  Application.on('openFiles', ({ paths }) => void openPaths(paths, true));
  Application.on('reopen', () => {
    if (untracked(openWindows).length) return;
    mainWindowReopened();
    mainWindowOpen.set(true);
  });
}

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
  /** Escape closes the error banner and an open search, as Electron's `dismissPopovers`. */
  effect(() => {
    if (!notice()) return;
    return keymap.bind(
      'escape',
      () => {
        notice.set(null);
        if (untracked(searchOpen)) searchOpen.set(false);
      },
      { when: 'always' },
    );
  });
  effect(() => {
    const doc = currentDocument();
    if (doc) void refreshPdfApplications(doc.id);
  });
  return (
    <View
      testID="app"
      class="flex-1"
      macos={windowMaterial()}
      style={{
        backgroundColor: windowFill(),
        direction: uiDirection(),
      }}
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
      <TranslationDialogs />
      <Toast />
    </View>
  );
}

setUp();
setWindowContent(App);
mount(() => (
  <>
    <Window
      id="main"
      title={windowTitle('main')}
      {...DOCUMENT_WINDOW}
      titleBar={{
        style: 'hidden',
        height: 64,
        controlsOffset: { x: 18, y: 24 },
        controls: immersiveHeaderHidden() ? 'app' : 'system',
      }}
      open={mainWindowOpen()}
      onFocusChange={({ focused }) => {
        windowFocused('main', focused);
        if (!focused) notice.set(null);
      }}
      onOpenChange={({ open }) => {
        mainWindowOpen.set(open);
        if (!open) windowClosed('main', focusedWindow()?.id);
      }}
    >
      {() => <WindowContent id="main" />}
    </Window>
    <SettingsWindow />
    <DeveloperWindow />
  </>
));
