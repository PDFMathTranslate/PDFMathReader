import { uiLanguageLabel } from '../i18n/languages';
import { signal, untracked } from 'nsh';
import { Application, isAvailable, Menu } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { generateContents, tocGenerationEnabled } from '../aids/contents';
import { opensWindows } from '../aids/display';
import { at } from '../aids/strings';
import { showCompanionDialog } from '../companion/companion';
import { annotationsExportable, exportAnnotations } from '../annotations/export';
import { annotationsVisible, hasAnnotations } from '../annotations/state';
import { canRedo, canUndo, editing as pageEditing, redoEdit, undoEdit } from '../gallery/edits';
import { galleryCommands } from '../gallery/GalleryView';
import { library } from '../library';
import {
  canNavigate,
  firstPage,
  GO_PERCENTS,
  goToPercent,
  lastPage,
  nextPage,
  previousPage,
} from '../navigation/commands';
import {
  fitHeight,
  fitMode,
  fitWidth,
  PAGES_PER_ROW,
  type PagesPerRow,
  pagesPerRow,
  READING_DIRECTIONS,
  readingDirection,
  setPagesPerRow,
  setReadingDirection,
  toggleViewMode,
  viewMode,
} from '../reader/mode';
import {
  adjustCrop,
  openCropDialog,
  resetCrop,
  toggleTrimMargins,
  trimMargins,
} from '../reader/crop';
import { navText } from '../navigation/strings';
import { focusSearchField } from '../search/SearchBar';
import {
  ENGINES,
  INTERFACE_LANGUAGES,
  LANGUAGES,
  preferences,
  SERVICES,
  setPreference,
} from '../settings/preferences';
import { languageName } from '../settings/language-names';
import { serviceSelectable } from '../settings/chatgpt';
import { closeSettings, settingsSection, toggleSettings } from '../settings/SettingsPanel';
import { key, recordingShortcut, type ShortcutId } from '../settings/shortcuts';
import { type SettingsKey, st } from '../settings/strings';
import {
  activeTab,
  canMoveTabToNewWindow,
  closeDocument,
  closeOtherTabs,
  closeTab,
  currentDocument,
  newTab,
  openFromLibrary,
  openFromPicker,
  openWindows,
  reopenClosedTab,
  searchOpen,
  selectAdjacentTab,
  settingsOpen,
  showLibrary,
  sidebarVisible,
  tabs,
  zoom,
  zoomBy,
  ZOOM_STEP,
} from '../session';
import { tabText } from '../tabs/strings';
import { copyHoveredParagraph, translationCommands } from '../translation/commands';
import { engineAvailability } from '../translation/engines';
import { showTranslations } from '../translation/state';
import { menuText } from './menu-strings';
import { changeTabs, toggleSidebar } from './motion';
import {
  continueReadingIn,
  documentFileAction,
  pdfApplications,
  translatedFileReady,
} from './open-with';
import { alignPages, rotateCurrentPage } from './page-commands';
import {
  closeLiveWindow,
  mergeWindows,
  moveTabToWindow,
  newWindow,
  settingsWindowFocused,
} from './windows';
import { t } from './strings';
import { showToast } from './Toast';

type MenuItems = Parameters<typeof Menu.setApplicationMenu>[0] & unknown[];

/** The window's open state, which File › Close Window closes and the Dock's reopen opens again. */
export const mainWindowOpen = signal(true);

/** A command's shortcut for its menu item: none while Settings › Keyboard Shortcuts records one,
 * so the keys reach the recorder. */
function shortcut(id: ShortcutId): string | undefined {
  return recordingShortcut() ? undefined : key(id);
}
function menuShortcut(id: ShortcutId): string | undefined {
  const value = shortcut(id);
  return value &&
    /^(?:pageup|pagedown|up|down|left|right|home|end|space|shift\+(?:up|down|left|right))$/.test(
      value,
    )
    ? undefined
    : value;
}

/** Close Document (⌘W), as the Electron app does it: a tab's document goes back to the start page
 * (remembered for Reopen Closed Tab), or the tab closes when another tab shows a document; a start
 * page closes its tab, and the app quits when no other tab shows a document. With the settings
 * window focused (or the settings sheet open off the desktops), it closes the settings, as
 * Electron's ⌘W acts on the focused window. */
export function closeCommand(): void {
  if (untracked(settingsOpen) && (settingsWindowFocused() || !isAvailable)) {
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
export function findCommand(): void {
  if (untracked(searchOpen)) focusSearchField();
  else searchOpen.set(true);
}

/** File › Close Window (⌃W): the focused window, the settings window included. */
function closeWindowCommand(): void {
  if (untracked(settingsOpen) && settingsWindowFocused()) closeSettings();
  else closeLiveWindow();
}

/** Opens the settings on `section`, as Electron's Choose Language… and Choose Kernel… do. */
function openSettingsAt(section: 'translation' | 'kernel'): void {
  settingsSection.set(section);
  if (!untracked(settingsOpen)) toggleSettings();
}

/** Edit › Copy: in comparison mode the paragraph under the pointer, as Electron's reader commands
 * copy it; otherwise the system's copy of the focused view's selection. */
async function copyCommand(): Promise<void> {
  if (await copyHoveredParagraph()) return;
  Menu.perform('copy');
}

/** Edit › Generate Table of Contents (Experimental): builds contents for a document without
 * bookmarks and shows the sidebar, which switches to them when they are done. */
async function generateTableOfContents(): Promise<void> {
  const doc = untracked(currentDocument);
  if (!doc) return;
  if (!untracked(sidebarVisible)) toggleSidebar();
  const result = await generateContents(doc, await Pdf.outline(doc.id));
  if (result === 'exists') showToast(at('tocExists'), 3500);
}

/** The Edit menu: Electron's Preference, the text editing items and, while the page gallery
 * shows, its page edits (undo and redo page edits, copy, paste, duplicate, delete, select all);
 * the page edits; Generate Table of Contents, available while the experimental setting is on. */
function editMenu(): MenuItems {
  const doc = currentDocument();
  const pages = galleryCommands();
  const gallery = !!doc && !!pages && viewMode() === 'gallery' && !settingsOpen();
  const editing: MenuItems =
    gallery && pages && doc
      ? [
          {
            label: t('undo'),
            shortcut: shortcut('undo'),
            disabled: !canUndo(doc.id),
            onSelect: () => void undoEdit(untracked(activeTab), doc),
          },
          {
            label: t('redo'),
            shortcut: shortcut('redo'),
            disabled: !canRedo(doc.id),
            onSelect: () => void redoEdit(untracked(activeTab), doc),
          },
          { type: 'separator' },
          {
            label: t('copy'),
            shortcut: shortcut('copy'),
            disabled: !pages.hasSelection(),
            onSelect: pages.copy,
          },
          {
            label: t('paste'),
            shortcut: shortcut('paste'),
            disabled: !pages.canPaste(),
            onSelect: pages.paste,
          },
          {
            label: t('duplicate'),
            shortcut: shortcut('duplicate'),
            disabled: !pages.hasSelection(),
            onSelect: pages.duplicate,
          },
          { label: t('delete'), disabled: !pages.hasSelection(), onSelect: pages.remove },
          { label: t('selectAll'), shortcut: shortcut('selectAll'), onSelect: pages.selectAll },
        ]
      : [
          { role: 'undo', label: t('undo') },
          { role: 'redo', label: t('redo') },
          { type: 'separator' },
          { role: 'cut' },
          {
            label: t('copy'),
            shortcut: shortcut('copy'),
            onSelect: () => void copyCommand(),
          },
          { role: 'paste' },
          { role: 'selectAll' },
        ];
  return [
    { label: menuText('preference'), shortcut: shortcut('preferences'), onSelect: toggleSettings },
    { type: 'separator' },
    ...editing,
    { type: 'separator' },
    {
      label: menuText('rotatePage'),
      shortcut: shortcut('rotatePage'),
      disabled: !doc || pageEditing(),
      onSelect: () => void rotateCurrentPage(),
    },
    {
      label: menuText('alignWidths'),
      shortcut: shortcut('alignWidths'),
      disabled: !doc || pageEditing(),
      onSelect: () => void alignPages('width'),
    },
    {
      label: menuText('alignHeights'),
      shortcut: shortcut('alignHeights'),
      disabled: !doc || pageEditing(),
      onSelect: () => void alignPages('height'),
    },
    { type: 'separator' },
    {
      label: menuText('generateToc'),
      shortcut: shortcut('generate-toc'),
      disabled: !doc || !tocGenerationEnabled(),
      onSelect: () => void generateTableOfContents(),
    },
  ];
}

/** File's recent documents, as Electron lists them under its disabled Recent Documents
 * heading: the start page's documents, newest first, or No Recent Documents. */
function recentItems(): MenuItems {
  const entries = library();
  if (!entries.length) return [{ label: menuText('noRecentDocuments'), disabled: true }];
  return entries.slice(0, 20).map((entry) => ({
    label: entry.title,
    onSelect: () => void openFromLibrary(entry.id),
  }));
}

/** File › Continue Reading in Another App: the apps Launch Services offers for PDFs, or No PDF
 * Applications Available. */
function otherAppItems(id: string): MenuItems {
  const known = pdfApplications();
  const apps = known?.id === id ? known.apps : [];
  return apps.length
    ? apps.map((app) => ({ label: app.name, onSelect: () => continueReadingIn(id, app) }))
    : [{ label: menuText('noPdfApps'), disabled: true }];
}

/** Electron's View Original / Translated File in Finder and AirDrop Original / Translated File:
 * on with a document, the translated ones once the kernel has translated a page. */
function fileActionItems(): MenuItems {
  const doc = currentDocument();
  const translated = !!doc && translatedFileReady(doc);
  const item = (
    label: Parameters<typeof menuText>[0],
    kind: 'original' | 'translated',
    action: 'reveal' | 'airdrop',
  ) => ({
    label: menuText(label),
    disabled: !doc || (kind === 'translated' && !translated),
    onSelect: () => doc && documentFileAction(doc, kind, action),
  });
  return [
    item('viewInFinder', 'original', 'reveal'),
    item('viewTranslatedInFinder', 'translated', 'reveal'),
    item('airdropOriginal', 'original', 'airdrop'),
    item('airdropTranslated', 'translated', 'airdrop'),
  ];
}

function fileMenu(): MenuItems {
  const doc = currentDocument();
  return [
    { label: menuText('newWindow'), shortcut: shortcut('newWindow'), onSelect: newWindow },
    ...(opensWindows()
      ? []
      : [
          {
            label: tabText('newTab'),
            shortcut: shortcut('newTab'),
            onSelect: () => changeTabs(() => newTab()),
          },
          {
            label: tabText('reopenClosedTab'),
            shortcut: shortcut('reopenClosedTab'),
            onSelect: () => changeTabs(reopenClosedTab),
          },
        ]),
    {
      label: menuText('openPdf'),
      shortcut: shortcut('open'),
      onSelect: () => void openFromPicker(),
    },
    { label: t('library'), shortcut: shortcut('library'), onSelect: showLibrary },
    { type: 'separator' },
    { label: menuText('recentDocuments'), disabled: true },
    ...recentItems(),
    { type: 'separator' },
    doc
      ? { label: menuText('continueReading'), submenu: otherAppItems(doc.id) }
      : { label: menuText('continueReading'), disabled: true },
    annotationsExportable()
      ? {
          label: menuText('exportAnnotations'),
          submenu: [
            {
              label: menuText('asMarkdownList'),
              onSelect: () => void exportAnnotations('markdown'),
            },
            {
              label: menuText('asMarkdownOutline'),
              onSelect: () => void exportAnnotations('markdown-outline'),
            },
            { label: menuText('asPlainText'), onSelect: () => void exportAnnotations('text') },
          ],
        }
      : { label: menuText('exportAnnotations'), disabled: true },
    { type: 'separator' },
    ...fileActionItems(),
    { type: 'separator' },
    {
      label: tabText('closeDocument'),
      shortcut: shortcut('closeDocument'),
      onSelect: closeCommand,
    },
    {
      label: menuText('closeWindow'),
      shortcut: shortcut('closeWindow'),
      onSelect: closeWindowCommand,
    },
  ];
}

/** Electron's View › Pages per Row: One Side ⌘1, Two Sides ⌘2, Quad Side ⌘3. */
const PER_ROW: Record<
  PagesPerRow,
  { label: 'oneSide' | 'twoSides' | 'quadSide'; key: ShortcutId }
> = {
  1: { label: 'oneSide', key: 'onePage' },
  2: { label: 'twoSides', key: 'twoPages' },
  4: { label: 'quadSide', key: 'fourPages' },
};

/** Electron's View menu: Find…, Show Original / Translation, the zooms and fits, Toggle Sidebar;
 * Show Highlights and Comments and Page Crop; the Layout and Pages per Row choices under their
 * headings (a row of pages only in vertical layout); Toggle Full Screen. Page Gallery is this
 * app's own. */
function viewMenu(): MenuItems {
  const reading = currentDocument() !== null;
  const vertical = readingDirection() === 'vertical';
  return [
    { label: t('find'), shortcut: shortcut('find'), disabled: !reading, onSelect: findCommand },
    {
      label: menuText('showOriginalTranslation'),
      shortcut: shortcut('showTranslation'),
      disabled: !reading,
      onSelect: () => showTranslations.update((shown) => !shown),
    },
    { label: menuText('zoomIn'), shortcut: shortcut('zoomIn'), onSelect: () => zoomBy(ZOOM_STEP) },
    {
      label: menuText('zoomOut'),
      shortcut: shortcut('zoomOut'),
      onSelect: () => zoomBy(-ZOOM_STEP),
    },
    {
      label: menuText('fitWidth'),
      shortcut: shortcut('fitWidth'),
      disabled: !reading,
      onSelect: fitWidth,
    },
    {
      label: menuText('fitHeight'),
      shortcut: shortcut('fitHeight'),
      disabled: !reading,
      onSelect: fitHeight,
    },
    {
      label: menuText('toggleSidebar'),
      shortcut: shortcut('toggleSidebar'),
      disabled: !reading,
      onSelect: toggleSidebar,
    },
    { type: 'separator' },
    {
      label: menuText('showHighlights'),
      shortcut: shortcut('annotations'),
      disabled: !reading || !hasAnnotations(),
      checked: annotationsVisible(),
      onSelect: () => annotationsVisible.update((shown) => !shown),
    },
    { label: navText('pageCrop'), submenu: pageCropMenu() },
    {
      label: tabText('pageGallery'),
      disabled: !reading,
      checked: viewMode() === 'gallery',
      onSelect: toggleViewMode,
    },
    { type: 'separator' },
    { label: navText('layout'), disabled: true },
    ...READING_DIRECTIONS.map((direction) => ({
      label: navText(direction),
      shortcut: shortcut(direction === 'vertical' ? 'layout:vertical' : 'layout:horizontal'),
      checked: readingDirection() === direction,
      onSelect: () => setReadingDirection(direction),
    })),
    { type: 'separator' },
    { label: t('pagesPerRow'), disabled: true },
    ...PAGES_PER_ROW.map((count) => ({
      label: t(PER_ROW[count].label),
      shortcut: shortcut(PER_ROW[count].key),
      disabled: !vertical,
      checked: pagesPerRow() === count,
      onSelect: () => setPagesPerRow(count),
    })),
    { type: 'separator' },
    {
      role: 'toggleFullScreen',
      label: menuText('toggleFullScreen'),
      shortcut: shortcut('toggle-fullscreen'),
    },
  ];
}

/** Electron's View › Page Crop: the crop dialog, Trim Margins, the four steps and Reset, with
 * no shortcuts; the dialog and Trim Margins off without a document, the steps and Reset on and
 * doing nothing then, as Electron's. */
function pageCropMenu(): MenuItems {
  const off = !canNavigate();
  return [
    {
      label: navText('adjustCrop'),
      shortcut: shortcut('crop:interactive'),
      disabled: off,
      onSelect: openCropDialog,
    },
    { type: 'separator' },
    {
      label: navText('trimMargins'),
      shortcut: shortcut('crop:toggle'),
      disabled: off,
      checked: !off && trimMargins(),
      onSelect: toggleTrimMargins,
    },
    { type: 'separator' },
    {
      label: navText('cropMoreHorizontally'),
      shortcut: shortcut('crop:x:more'),
      onSelect: () => adjustCrop('x', 1),
    },
    {
      label: navText('cropLessHorizontally'),
      shortcut: shortcut('crop:x:less'),
      onSelect: () => adjustCrop('x', -1),
    },
    {
      label: navText('cropMoreVertically'),
      shortcut: shortcut('crop:y:more'),
      onSelect: () => adjustCrop('y', 1),
    },
    {
      label: navText('cropLessVertically'),
      shortcut: shortcut('crop:y:less'),
      onSelect: () => adjustCrop('y', -1),
    },
    { label: navText('resetCrop'), shortcut: shortcut('crop:reset'), onSelect: resetCrop },
  ];
}

function goMenu(): MenuItems {
  const enabled = canNavigate();
  return [
    {
      label: menuText('previousPage'),
      shortcut: menuShortcut('page-previous'),
      disabled: !enabled,
      onSelect: previousPage,
    },
    {
      label: menuText('nextPage'),
      shortcut: menuShortcut('page-next'),
      disabled: !enabled,
      onSelect: nextPage,
    },
    {
      label: menuText('firstPage'),
      shortcut: menuShortcut('page-first'),
      disabled: !enabled,
      onSelect: firstPage,
    },
    {
      label: menuText('lastPage'),
      shortcut: menuShortcut('page-last'),
      disabled: !enabled,
      onSelect: lastPage,
    },
    { type: 'separator' },
    ...GO_PERCENTS.map((percent) => ({
      label: menuText('goToPercent', { percent }),
      shortcut: shortcut(`percent:${percent}`),
      disabled: !enabled,
      onSelect: () => goToPercent(percent),
    })),
  ];
}

const ENGINE_NAMES: Record<(typeof ENGINES)[number], SettingsKey> = {
  pdf_inspector: 'ultraFast',
  pdf_math_fast: 'fast',
  pdf_math_precise: 'precise',
};

const SERVICE_NAMES: Record<(typeof SERVICES)[number], SettingsKey> = {
  auto: 'serviceAuto',
  'siliconflow-free': 'siliconflow-free',
  'apple-local': 'apple-local',
  openai: 'openai',
  'chatgpt-subscription': 'chatgpt-subscription',
};

/** Electron's Translation › Kernel, Source Language, Target Language, Service Provider and
 * Interface Language: radio submenus over the same preferences as the settings. */
function optionMenus(): MenuItems {
  const prefs = preferences();
  const radio = <T extends string>(
    label: string,
    values: readonly { value: T; title: string; disabled?: boolean }[],
    selected: T,
    choose: (value: T) => void,
  ) => ({
    label,
    submenu: values.map((option) => ({
      label: option.title,
      checked: option.value === selected,
      disabled: option.disabled,
      onSelect: () => choose(option.value),
    })),
  });
  const languages = LANGUAGES.map((language) => ({
    value: language.name,
    title: languageName(language.name),
  }));
  return [
    radio(
      menuText('kernel'),
      ENGINES.map((engine) => ({
        value: engine,
        title: st(ENGINE_NAMES[engine]),
        disabled: engineAvailability().installing !== null,
      })),
      prefs.engine,
      (value) => setPreference('engine', value),
    ),
    radio(menuText('sourceLanguage'), languages, prefs.sourceLanguage, (value) =>
      setPreference('sourceLanguage', value),
    ),
    radio(menuText('targetLanguage'), languages, prefs.targetLanguage, (value) =>
      setPreference('targetLanguage', value),
    ),
    radio(
      menuText('serviceProvider'),
      SERVICES.filter(serviceSelectable).map((service) => ({
        value: service,
        title: st(SERVICE_NAMES[service]),
      })),
      prefs.service,
      (value) => setPreference('service', value),
    ),
    radio(
      menuText('interfaceLanguage'),
      INTERFACE_LANGUAGES.map((language) => ({
        value: language,
        title: language === 'system' ? st('systemLanguage') : uiLanguageLabel(language),
      })),
      prefs.interfaceLanguage,
      (value) => setPreference('interfaceLanguage', value),
    ),
  ];
}

/** Electron's Translation menu: the option submenus; Translate All Pages, Stop All Tasks, Force
 * Retranslate, Choose Language…, Choose Kernel… and Share Kernels with iPhone and iPad…; then
 * Compare…. Resume Translation (after Stop All Tasks), Comparison Mode and Paragraph Details are
 * this app's own. */
function translationMenu(): MenuItems {
  const reading = currentDocument() !== null;
  const command = (id: string) => {
    const entry = translationCommands.find((candidate) => candidate.id === id);
    if (!entry) return null;
    return {
      label: entry.label(),
      shortcut: recordingShortcut()
        ? undefined
        : (shortcut(
            id === 'translation-compare'
              ? 'compare-translations'
              : id === 'translation-all-pages'
                ? 'translate-all-pages'
                : id === 'translation-force-retranslate'
                  ? 'force-retranslate'
                  : (id as ShortcutId),
          ) ?? entry.accelerator),
      disabled: !reading || (entry.enabled ? !entry.enabled() : false),
      checked: entry.checked?.(),
      onSelect: entry.run,
    };
  };
  const own = translationCommands
    .filter((entry) => !ELECTRON_TRANSLATION_COMMANDS.includes(entry.id))
    .filter((entry) => entry.id !== 'translation-resume-tasks')
    .map((entry) => command(entry.id));
  return [
    ...optionMenus(),
    { type: 'separator' },
    command('translation-all-pages'),
    command('translation-stop-all-tasks'),
    command('translation-resume-tasks'),
    command('translation-force-retranslate'),
    {
      label: menuText('chooseLanguage'),
      shortcut: shortcut('chooseLanguage'),
      onSelect: () => openSettingsAt('translation'),
    },
    {
      label: menuText('chooseKernel'),
      shortcut: shortcut('chooseKernel'),
      onSelect: () => openSettingsAt('kernel'),
    },
    { label: at('companionMenu'), onSelect: () => void showCompanionDialog() },
    { type: 'separator' },
    command('translation-compare'),
    own.length > 0 && { type: 'separator' },
    ...own,
  ];
}

/** The Translation commands Electron's menu has, by id; the others are this app's own. */
const ELECTRON_TRANSLATION_COMMANDS = [
  'translation-all-pages',
  'translation-stop-all-tasks',
  'translation-force-retranslate',
  'translation-compare',
];

/** Electron's Window menu: Minimize and Zoom, the tab commands while documents open in tabs,
 * and Bring All to Front with the windows, which macOS adds to the menu holding a window role. */
function windowMenu(): MenuItems {
  const several = tabs().length > 1;
  return [
    { role: 'minimize', label: menuText('minimize') },
    { role: 'zoom', label: menuText('zoom') },
    ...(opensWindows()
      ? []
      : ([
          { type: 'separator' },
          {
            label: tabText('showPreviousTab'),
            shortcut: shortcut('previousTab'),
            disabled: !several,
            onSelect: () => selectAdjacentTab(-1),
          },
          {
            label: tabText('showNextTab'),
            shortcut: shortcut('nextTab'),
            disabled: !several,
            onSelect: () => selectAdjacentTab(1),
          },
          {
            label: menuText('moveTabToNewWindow'),
            disabled: !canMoveTabToNewWindow(),
            onSelect: () => moveTabToWindow(),
          },
          {
            label: menuText('mergeAllWindows'),
            disabled: openWindows().length < 2,
            onSelect: mergeWindows,
          },
        ] as MenuItems)),
  ];
}

/** The menu bar, Electron's `application-menu.mjs` tree: the app menu (About, Settings…, Quit),
 * File, Edit, View, Go, Translation and Window, built from what the window shows. */
export function menuTemplate(): MenuItems {
  return [
    {
      label: t('appName'),
      submenu: [
        { role: 'about', label: menuText('about', { name: t('appName') }) },
        { label: menuText('settings'), shortcut: shortcut('settings'), onSelect: toggleSettings },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'showAll' },
        { type: 'separator' },
        { role: 'quit', label: menuText('quit', { name: t('appName') }) },
      ],
    },
    { label: t('file'), submenu: fileMenu() },
    { label: t('edit'), submenu: editMenu() },
    { label: t('view'), submenu: viewMenu() },
    { label: menuText('go'), submenu: goMenu() },
    { label: menuText('translation'), submenu: translationMenu() },
    { label: tabText('window'), submenu: windowMenu() },
  ];
}

let pendingMenu: MenuItems | null = null;

/** Builds the menu bar from what the window shows and hands it to the system after the reactive
 * run that built it, since setting the menu updates state of its own. Run it in an `effect`. */
export function applicationMenu(): void {
  const template = menuTemplate();
  pendingMenu = template;
  queueMicrotask(() => {
    if (pendingMenu === template) Menu.setApplicationMenu(template);
  });
}
