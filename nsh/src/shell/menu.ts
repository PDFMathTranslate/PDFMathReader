import { signal, untracked } from 'nsh';
import { Application, Menu } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { generateContents, tocGenerationEnabled } from '../aids/contents';
import { opensWindows } from '../aids/display';
import { at } from '../aids/strings';
import { showCompanionDialog } from '../companion/companion';
import { annotationsExportable, exportAnnotations } from '../annotations/export';
import {
  annotationsVisible,
  hasAnnotations,
  hasTextSelection,
  selectionText,
} from '../annotations/state';
import { canRedo, canUndo, editing as pageEditing, redoEdit, undoEdit } from '../gallery/edits';
import { galleryCommands } from '../gallery/GalleryView';
import { clearLibrary, library } from '../library';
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
  SUPPORTED_SERVICES,
} from '../settings/preferences';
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
  notice,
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
import {
  copyHoveredParagraph,
  openQuickGlossary,
  translationCommands,
} from '../translation/commands';
import { tr } from '../translation/strings';
import { engineSelectable } from '../translation/engines';
import { showTranslations } from '../translation/state';
import { menuText } from './menu-strings';
import { changeTabs, toggleSidebar } from './motion';
import { continueReadingIn, pdfApplications, revealDocument } from './open-with';
import { alignPages, rotateCurrentPage } from './page-commands';
import { closeLiveWindow, mergeWindows, moveTabToWindow, newWindow } from './windows';
import { t } from './strings';

type MenuItems = Parameters<typeof Menu.setApplicationMenu>[0] & unknown[];

/** The window's open state, which File › Close Window closes and the Dock's reopen opens again. */
export const mainWindowOpen = signal(true);

/** A command's shortcut for its menu item: none while Settings › Keyboard Shortcuts records one,
 * so the keys reach the recorder. */
function shortcut(id: ShortcutId): string | undefined {
  return recordingShortcut() ? undefined : key(id);
}

/** Close Document (⌘W), as the Electron app does it: a tab's document goes back to the start page
 * (remembered for Reopen Closed Tab), or the tab closes when another tab shows a document; a start
 * page closes its tab, and the app quits when no other tab shows a document. Open settings
 * close first, as Electron's settings window does. */
export function closeCommand(): void {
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
export function findCommand(): void {
  if (untracked(searchOpen)) focusSearchField();
  else searchOpen.set(true);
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
  if (result === 'exists') notice.set(at('tocExists'));
}

/** The Edit menu: Electron's Preference, the text editing items and, while the page gallery
 * shows, its page edits (undo and redo page edits, copy, paste, duplicate, delete, select all);
 * Generate Table of Contents while the experimental setting is on. */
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
    { label: menuText('preference'), onSelect: toggleSettings },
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
    {
      label: tr('addToGlossary'),
      disabled: !doc || !hasTextSelection(),
      onSelect: () => openQuickGlossary(selectionText()),
    },
    tocGenerationEnabled() && { type: 'separator' },
    tocGenerationEnabled() && {
      label: at('tocGenerate'),
      disabled: !doc,
      onSelect: () => void generateTableOfContents(),
    },
  ];
}

/** File › Recent Documents: the start page's documents, newest first, and Clear Menu. */
function recentItems(): MenuItems {
  const entries = library();
  if (!entries.length) return [{ label: menuText('noRecentDocuments'), disabled: true }];
  return [
    ...entries.slice(0, 20).map((entry) => ({
      label: entry.title,
      onSelect: () => void openFromLibrary(entry.id),
    })),
    { type: 'separator' },
    { label: menuText('clearRecents'), onSelect: () => void clearLibrary() },
  ];
}

/** File › Continue Reading in Another App: the apps that open PDFs, the default one first. */
function otherAppItems(id: string): MenuItems {
  const known = pdfApplications();
  const apps = known?.id === id ? known.apps : [];
  return [
    { label: menuText('defaultApp'), onSelect: () => continueReadingIn(id, null) },
    { type: 'separator' },
    ...(apps.length
      ? apps.map((app) => ({ label: app.name, onSelect: () => continueReadingIn(id, app) }))
      : [{ label: menuText('noPdfApps'), disabled: true }]),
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
    { label: menuText('recentDocuments'), submenu: recentItems() },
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
    {
      label: menuText('viewInFinder'),
      disabled: !doc,
      onSelect: () => doc && revealDocument(doc.id),
    },
    { type: 'separator' },
    {
      label: tabText('closeDocument'),
      shortcut: shortcut('closeDocument'),
      onSelect: closeCommand,
    },
    {
      label: menuText('closeWindow'),
      shortcut: shortcut('closeWindow'),
      onSelect: closeLiveWindow,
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

function viewMenu(): MenuItems {
  const reading = currentDocument() !== null;
  return [
    { label: t('find'), shortcut: shortcut('find'), disabled: !reading, onSelect: findCommand },
    {
      label: menuText('showOriginalTranslation'),
      shortcut: shortcut('showTranslation'),
      disabled: !reading,
      checked: showTranslations(),
      onSelect: () => showTranslations.update((shown) => !shown),
    },
    { label: t('zoomIn'), shortcut: shortcut('zoomIn'), onSelect: () => zoomBy(ZOOM_STEP) },
    { label: t('zoomOut'), shortcut: shortcut('zoomOut'), onSelect: () => zoomBy(-ZOOM_STEP) },
    {
      label: t('actualSize'),
      shortcut: shortcut('fitWidth'),
      disabled: !reading,
      checked: reading && zoom() === null && fitMode() === 'width',
      onSelect: fitWidth,
    },
    {
      label: t('fitHeight'),
      shortcut: shortcut('fitHeight'),
      disabled: !reading,
      checked: reading && zoom() === null && fitMode() === 'height',
      onSelect: fitHeight,
    },
    {
      label: menuText('toggleSidebar'),
      shortcut: shortcut('toggleSidebar'),
      disabled: !reading,
      checked: sidebarVisible(),
      onSelect: toggleSidebar,
    },
    { type: 'separator' },
    {
      label: menuText('showHighlights'),
      disabled: !reading || !hasAnnotations(),
      checked: annotationsVisible(),
      onSelect: () => annotationsVisible.update((shown) => !shown),
    },
    {
      label: tabText('pageGallery'),
      disabled: !reading,
      checked: viewMode() === 'gallery',
      onSelect: toggleViewMode,
    },
    { type: 'separator' },
    { label: t('pagesPerRow'), disabled: true },
    ...PAGES_PER_ROW.map((count) => ({
      label: t(PER_ROW[count].label),
      shortcut: shortcut(PER_ROW[count].key),
      disabled: !reading,
      checked: reading && pagesPerRow() === count,
      onSelect: () => setPagesPerRow(count),
    })),
    { type: 'separator' },
    { label: navText('pageCrop'), submenu: pageCropMenu() },
    { label: navText('layout'), submenu: layoutMenu() },
    { type: 'separator' },
    { role: 'toggleFullScreen', label: menuText('toggleFullScreen') },
  ];
}

/** Electron's View › Page Crop: the crop dialog, Trim Margins, the four steps and Reset, with
 * no shortcuts; all off without a document. */
function pageCropMenu(): MenuItems {
  const off = !canNavigate();
  return [
    { label: navText('adjustCrop'), disabled: off, onSelect: openCropDialog },
    { type: 'separator' },
    {
      label: navText('trimMargins'),
      disabled: off,
      checked: !off && trimMargins(),
      onSelect: toggleTrimMargins,
    },
    { type: 'separator' },
    {
      label: navText('cropMoreHorizontally'),
      disabled: off,
      onSelect: () => adjustCrop('x', 1),
    },
    {
      label: navText('cropLessHorizontally'),
      disabled: off,
      onSelect: () => adjustCrop('x', -1),
    },
    { label: navText('cropMoreVertically'), disabled: off, onSelect: () => adjustCrop('y', 1) },
    { label: navText('cropLessVertically'), disabled: off, onSelect: () => adjustCrop('y', -1) },
    { type: 'separator' },
    { label: navText('resetCrop'), disabled: off, onSelect: resetCrop },
  ];
}

/** Electron's View › Layout: vertical or horizontal reading, one checked. */
function layoutMenu(): MenuItems {
  const off = !canNavigate();
  return READING_DIRECTIONS.map((direction) => ({
    label: navText(direction),
    disabled: off,
    checked: !off && readingDirection() === direction,
    onSelect: () => setReadingDirection(direction),
  }));
}

function goMenu(): MenuItems {
  const enabled = canNavigate();
  return [
    { label: menuText('previousPage'), disabled: !enabled, onSelect: previousPage },
    { label: menuText('nextPage'), disabled: !enabled, onSelect: nextPage },
    { label: menuText('firstPage'), disabled: !enabled, onSelect: firstPage },
    { label: menuText('lastPage'), disabled: !enabled, onSelect: lastPage },
    { type: 'separator' },
    ...GO_PERCENTS.map((percent) => ({
      label: menuText('goToPercent', { percent }),
      shortcut: recordingShortcut() ? undefined : `mod+shift+${(percent / 10) % 10}`,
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
  const languages = LANGUAGES.map((language) => ({ value: language.name, title: language.label }));
  return [
    radio(
      menuText('kernel'),
      ENGINES.map((engine) => ({
        value: engine,
        title: st(ENGINE_NAMES[engine]),
        disabled: !engineSelectable(engine),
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
      SERVICES.map((service) => ({
        value: service,
        title: st(SERVICE_NAMES[service]),
        disabled: !SUPPORTED_SERVICES.includes(service),
      })),
      prefs.service,
      (value) => setPreference('service', value),
    ),
    radio(
      menuText('interfaceLanguage'),
      INTERFACE_LANGUAGES.map((language) => ({
        value: language,
        title:
          language === 'system' ? st('systemLanguage') : language === 'zh' ? '简体中文' : 'English',
      })),
      prefs.interfaceLanguage,
      (value) => setPreference('interfaceLanguage', value),
    ),
  ];
}

function translationMenu(): MenuItems {
  const reading = currentDocument() !== null;
  return [
    ...optionMenus(),
    { type: 'separator' },
    ...translationCommands.map((command) => ({
      label: command.label(),
      shortcut: command.accelerator && !recordingShortcut() ? command.accelerator : undefined,
      disabled: !reading || (command.enabled ? !command.enabled() : false),
      checked: command.checked?.(),
      onSelect: command.run,
    })),
    { type: 'separator' },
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
  ];
}

function windowMenu(): MenuItems {
  const several = tabs().length > 1;
  return [
    { role: 'minimize', label: menuText('minimize') },
    { role: 'zoom', label: menuText('zoom') },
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
    { type: 'separator' },
    {
      label: tabText('closeOtherTabs'),
      disabled: !several,
      onSelect: () => changeTabs(() => closeOtherTabs(untracked(activeTab))),
    },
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
