import { keymap, signal } from 'nsh';
import { t } from '../shell/strings';
import { menuText } from '../shell/menu-strings';
import { tabText } from '../tabs/strings';
import { preferences, setPreference } from './preferences';
import { st } from './strings';

/** The app's keyboard shortcuts by command id, as Electron ships them. The menus read them through
 * `key`, which applies the user's changes from Settings › Keyboard Shortcuts. */
export const KEYS = {
  newWindow: 'mod+n',
  newTab: 'mod+t',
  reopenClosedTab: 'mod+shift+t',
  open: 'mod+o',
  library: 'mod+shift+l',
  closeDocument: 'mod+w',
  closeWindow: 'mod+shift+w',
  settings: 'mod+,',
  undo: 'mod+z',
  redo: 'mod+shift+z',
  copy: 'mod+c',
  paste: 'mod+v',
  duplicate: 'mod+d',
  selectAll: 'mod+a',
  rotatePage: '',
  alignWidths: '',
  alignHeights: '',
  toggleSidebar: 'mod+b',
  showTranslation: 'mod+r',
  find: 'mod+f',
  zoomIn: 'mod+plus',
  zoomOut: 'mod+minus',
  fitWidth: 'mod+0',
  fitHeight: 'mod+9',
  onePage: 'mod+1',
  twoPages: 'mod+2',
  fourPages: 'mod+3',
  chooseLanguage: 'mod+l',
  chooseKernel: 'mod+k',
  previousTab: 'ctrl+shift+tab',
  nextTab: 'ctrl+tab',
  nextMatch: 'mod+g',
  previousMatch: 'mod+shift+g',
} as const;

export type ShortcutId = keyof typeof KEYS;

/** The command whose shortcut is being recorded in the settings; the menus drop their shortcuts
 * meanwhile so the keys reach the recorder. */
export const recordingShortcut = signal<ShortcutId | null>(null);

/** The keystroke of command `id` now: the user's own, the default, or `undefined` when the user
 * removed it. Reactive. */
export function key(id: ShortcutId): string | undefined {
  const own = preferences().general.shortcutBindings[id];
  const value = own ?? KEYS[id];
  return value === '' ? undefined : value;
}

/** Gives command `id` the keystroke `value` (`''` removes it, `null` restores the default). */
export function setShortcut(id: ShortcutId, value: string | null): void {
  const bindings = { ...preferences().general.shortcutBindings };
  if (value === null || value === KEYS[id]) delete bindings[id];
  else bindings[id] = value;
  setPreference('general', { ...preferences().general, shortcutBindings: bindings });
}

/** Restores every default shortcut. */
export function resetShortcuts(): void {
  setPreference('general', { ...preferences().general, shortcutBindings: {} });
}

/** Keys a shortcut may not use: typing keys alone, and the ones the platform keeps. */
const RESERVED = new Set(['mod+q', 'mod+h', 'mod+m', 'ctrl+mod+f']);

/** The keystroke a key press spells, as `KEYS` writes them (`mod+shift+t`), or `null` for a press
 * that is no shortcut (a modifier alone, a typing key without Command or Control). */
export function keystrokeOf(event: {
  key: string;
  code?: string;
  modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean };
}): string | null {
  const named: Record<string, string> = {
    Backspace: 'backspace',
    Delete: 'delete',
    Enter: 'enter',
    Tab: 'tab',
    ' ': 'space',
    ArrowUp: 'up',
    ArrowDown: 'down',
    ArrowLeft: 'left',
    ArrowRight: 'right',
    Home: 'home',
    End: 'end',
    PageUp: 'pageup',
    PageDown: 'pagedown',
    '=': 'plus',
    '+': 'plus',
    '-': 'minus',
  };
  const { modifiers } = event;
  const physical = /^(?:Key([A-Z])|Digit(\d))$/.exec(event.code ?? '');
  const name = physical
    ? (physical[1] ?? physical[2]).toLowerCase()
    : (named[event.key] ?? event.key.toLowerCase());
  const functionKey = /^f([1-9]|1\d|2[0-4])$/.test(name);
  if (!physical && !named[event.key] && [...name].length !== 1 && !functionKey) return null;
  if (!modifiers.platform && !modifiers.control && !functionKey) return null;
  const parts = [
    modifiers.control ? 'ctrl' : null,
    modifiers.alt ? 'alt' : null,
    modifiers.shift ? 'shift' : null,
    modifiers.platform ? 'mod' : null,
    name,
  ].filter(Boolean);
  const keystroke = parts.join('+');
  if (RESERVED.has(keystroke)) return null;
  try {
    keymap.label(keystroke);
  } catch {
    return null;
  }
  return keystroke;
}

export interface ShortcutEntry {
  label: string;
  keys: string[];
  /** The first and last of a run of keys (⌘1–⌘8), else alternatives. */
  range?: boolean;
  /** The command, for an entry the user may change. */
  id?: ShortcutId;
}

export interface ShortcutGroup {
  title: string;
  entries: ShortcutEntry[];
}

function entry(id: ShortcutId, label: string): ShortcutEntry {
  const value = key(id);
  return { id, label, keys: value ? [value] : [] };
}

/** What Settings › Keyboard Shortcuts lists, grouped as the menus are, in the interface
 * language. */
export function shortcutGroups(): ShortcutGroup[] {
  return [
    {
      title: t('file'),
      entries: [
        entry('newWindow', menuText('newWindow')),
        entry('newTab', tabText('newTab')),
        entry('reopenClosedTab', tabText('reopenClosedTab')),
        entry('open', t('open')),
        entry('library', t('library')),
        entry('closeDocument', tabText('closeDocument')),
        entry('closeWindow', menuText('closeWindow')),
        entry('settings', t('preferences')),
      ],
    },
    {
      title: t('edit'),
      entries: [
        entry('undo', t('undo')),
        entry('redo', t('redo')),
        entry('copy', t('copy')),
        entry('paste', t('paste')),
        entry('duplicate', t('duplicate')),
        entry('selectAll', t('selectAll')),
        entry('rotatePage', menuText('rotatePage')),
        entry('alignWidths', menuText('alignWidths')),
        entry('alignHeights', menuText('alignHeights')),
      ],
    },
    {
      title: t('view'),
      entries: [
        entry('find', t('find')),
        entry('showTranslation', menuText('showOriginalTranslation')),
        entry('zoomIn', t('zoomIn')),
        entry('zoomOut', t('zoomOut')),
        entry('fitWidth', t('actualSize')),
        entry('fitHeight', t('fitHeight')),
        entry('toggleSidebar', menuText('toggleSidebar')),
        entry('onePage', `${t('pagesPerRow')}: ${t('oneSide')}`),
        entry('twoPages', `${t('pagesPerRow')}: ${t('twoSides')}`),
        entry('fourPages', `${t('pagesPerRow')}: ${t('quadSide')}`),
      ],
    },
    {
      title: menuText('go'),
      entries: [
        {
          label: menuText('goToPercentRange'),
          keys: ['mod+shift+1', 'mod+shift+0'],
          range: true,
        },
      ],
    },
    {
      title: menuText('translation'),
      entries: [
        entry('chooseLanguage', menuText('chooseLanguage')),
        entry('chooseKernel', menuText('chooseKernel')),
      ],
    },
    {
      title: tabText('window'),
      entries: [
        entry('previousTab', tabText('showPreviousTab')),
        entry('nextTab', tabText('showNextTab')),
      ],
    },
    {
      title: st('shortcutSearch'),
      entries: [
        { label: st('shortcutNextMatch'), keys: [KEYS.nextMatch, 'enter'] },
        { label: st('shortcutPreviousMatch'), keys: [KEYS.previousMatch, 'shift+enter'] },
        { label: st('shortcutCloseSearch'), keys: ['escape'] },
      ],
    },
  ];
}

/** A keystroke with its modifiers in a fixed order, so `shift+mod+t` matches `mod+shift+t`. */
function canonical(keystroke: string): string {
  const parts = keystroke.split('+');
  const key = parts.pop() ?? '';
  return [...parts.sort(), key].join('+');
}

/** The command other than `id` that already uses `keystroke`, for the conflict warning. */
export function shortcutConflict(id: ShortcutId, keystroke: string): ShortcutEntry | null {
  const wanted = canonical(keystroke);
  for (const group of shortcutGroups())
    for (const other of group.entries)
      if (other.id && other.id !== id && other.keys.some((keys) => canonical(keys) === wanted))
        return other;
  return null;
}
