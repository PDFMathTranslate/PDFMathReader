import { keymap, signal } from 'nsh';
import { t } from '../shell/strings';
import { menuText } from '../shell/menu-strings';
import { tabText } from '../tabs/strings';
import { preferences, setPreference } from './preferences';
import {
  aliases,
  catalog,
  fromElectron,
  normalizeShortcut,
  toElectron,
  withBinding,
} from './shortcut-catalog';

export type ShortcutId = string;
export interface ShortcutEntry {
  label: string;
  keys: string[];
  id?: ShortcutId;
  range?: boolean;
}
export interface ShortcutGroup {
  title: string;
  entries: ShortcutEntry[];
}
export const recordingShortcut = signal<ShortcutId | null>(null);
export function bindingOverrides(): Record<string, string | null> {
  return storedBindings();
}
const get = (id: string) => catalog.find((e) => e.id === (aliases[id] ?? id));
const storedBindings = () => preferences().shortcutBindings;
const saveBindings = (bindings: Record<string, string | null>) =>
  setPreference('shortcutBindings', bindings);
export function key(id: ShortcutId): string | undefined {
  const e = get(id);
  if (!e) return;
  const own = storedBindings()[e.id];
  const binding = own === undefined ? e.defaults[0] : own;
  return binding ? fromElectron(String(binding)) : undefined;
}
export function keys(id: string): string[] {
  const e = get(id);
  if (!e) return [];
  const own = storedBindings()[e.id];
  return own === null
    ? []
    : own !== undefined
      ? [fromElectron(String(own))]
      : e.defaults.map(fromElectron);
}
export function setShortcut(id: ShortcutId, value: string | null) {
  const e = get(id);
  if (!e) return;
  saveBindings(withBinding(bindingOverrides(), e.id, value === null ? null : toElectron(value)));
}
/** Gives `id` its default keys again. Throws, as Electron does, when another command has one. */
export function restoreShortcut(id: ShortcutId) {
  const e = get(id);
  if (!e) return;
  saveBindings(withBinding(bindingOverrides(), e.id, undefined));
}
export function resetShortcuts() {
  saveBindings({});
}
export function shortcutCatalog() {
  return catalog;
}
export function keystrokeOf(event: {
  key: string;
  code?: string;
  modifiers: { control: boolean; alt: boolean; shift: boolean; platform: boolean };
}): string | null {
  const m = event.modifiers;
  const n =
    event.code?.match(/^Key([A-Z])$/)?.[1]?.toLowerCase() ??
    event.code?.match(/^Digit(\d)$/)?.[1] ??
    (
      {
        ArrowUp: 'up',
        ArrowDown: 'down',
        ArrowLeft: 'left',
        ArrowRight: 'right',
        PageUp: 'pageup',
        PageDown: 'pagedown',
        '=': '=',
        '+': 'plus',
        ' ': 'space',
        Backspace: 'backspace',
        Delete: 'delete',
        Tab: 'tab',
        Enter: 'enter',
        Home: 'home',
        End: 'end',
        F1: 'f1',
        F2: 'f2',
        F3: 'f3',
        F4: 'f4',
        F5: 'f5',
        F6: 'f6',
        F7: 'f7',
        F8: 'f8',
        F9: 'f9',
        F10: 'f10',
        F11: 'f11',
        F12: 'f12',
        F13: 'f13',
        F14: 'f14',
        F15: 'f15',
        F16: 'f16',
        F17: 'f17',
        F18: 'f18',
        F19: 'f19',
        F20: 'f20',
        F21: 'f21',
        F22: 'f22',
        F23: 'f23',
        F24: 'f24',
      } as Record<string, string>
    )[event.key] ??
    event.key.toLowerCase();
  const accelerator = [
    m.platform ? 'Command' : null,
    m.control ? 'Control' : null,
    m.alt ? 'Alt' : null,
    m.shift ? 'Shift' : null,
    n,
  ]
    .filter(Boolean)
    .join('+');
  const special =
    /^(?:f(?:[1-9]|1\d|2[0-4])|pageup|pagedown|up|down|left|right|home|end|space)$/.test(n);
  if (!m.platform && !m.control && !m.alt && !m.shift && !special) return null;
  try {
    return fromElectron(normalizeShortcut(accelerator));
  } catch {
    return null;
  }
}
/** The commands' names, as the menus show them. */
const LABELS: Record<string, () => string> = {
  settings: () => t('preferences'),
  open: () => menuText('openPdf'),
  search: () => t('find'),
  translation: () => menuText('showOriginalTranslation'),
  'fit-width': () => menuText('fitWidth'),
  'fit-height': () => menuText('fitHeight'),
  sidebar: () => menuText('toggleSidebar'),
  'zoom-in': () => menuText('zoomIn'),
  'zoom-out': () => menuText('zoomOut'),
  'page-edit:rotate': () => menuText('rotatePage'),
  'page-edit:align-width': () => menuText('alignWidths'),
  'page-edit:align-height': () => menuText('alignHeights'),
  language: () => menuText('chooseLanguage'),
  kernel: () => menuText('chooseKernel'),
  'new-window': () => menuText('newWindow'),
  'close-window': () => menuText('closeWindow'),
  'page-previous': () => menuText('previousPage'),
  'page-next': () => menuText('nextPage'),
  'page-first': () => menuText('firstPage'),
  'page-last': () => menuText('lastPage'),
  'toggle-fullscreen': () => menuText('toggleFullScreen'),
  'translate-all-pages': () => menuText('translateAllPages'),
  'force-retranslate': () => menuText('forceRetranslate'),
  'compare-translations': () => menuText('compare'),
  'new-tab': () => tabText('newTab'),
  'reopen-closed-tab': () => tabText('reopenClosedTab'),
  'close-document': () => tabText('closeDocument'),
  preferences: () => menuText('preference'),
  'generate-toc': () => menuText('generateToc'),
  annotations: () => menuText('showHighlights'),
  'crop:toggle': () => menuText('trimMargins'),
  'crop:interactive': () => menuText('adjustCrop'),
  'crop:x:more': () => menuText('cropMoreHorizontally'),
  'crop:x:less': () => menuText('cropLessHorizontally'),
  'crop:y:more': () => menuText('cropMoreVertically'),
  'crop:y:less': () => menuText('cropLessVertically'),
  'crop:reset': () => menuText('resetCrop'),
  'layout:vertical': () => menuText('vertical'),
  'layout:horizontal': () => menuText('horizontal'),
  'columns:1': () => t('oneSide'),
  'columns:2': () => t('twoSides'),
  'columns:4': () => t('quadSide'),
  'previous-tab': () => tabText('showPreviousTab'),
  'next-tab': () => tabText('showNextTab'),
};
function labelOf(id: string, label: string): string {
  const percent = /^percent:(\d+)$/.exec(id)?.[1];
  return percent ? menuText('goToPercent', { percent }) : (LABELS[id]?.() ?? label);
}
export function shortcutGroups(): ShortcutGroup[] {
  const out: ShortcutGroup[] = [];
  for (const e of catalog) {
    const title =
      (
        {
          File: t('file'),
          Edit: t('edit'),
          View: t('view'),
          navigation: menuText('go'),
          Translation: menuText('translation'),
          Window: tabText('window'),
        } as Record<string, string>
      )[e.group] ?? e.group;
    let g = out.find((x) => x.title === title);
    if (!g) out.push((g = { title, entries: [] }));
    g.entries.push({ id: e.id, label: labelOf(e.id, e.label), keys: keys(e.id) });
  }
  const order = [
    t('file'),
    menuText('translation'),
    t('edit'),
    t('view'),
    menuText('go'),
    tabText('window'),
  ];
  return out.sort((a, b) => order.indexOf(a.title) - order.indexOf(b.title));
}
/** The command a refused change named as having the key already. */
export function shortcutInUseBy(message: string): string {
  const id = /Shortcut already in use: ([\w:.-]+)/.exec(message)?.[1];
  return (
    shortcutGroups()
      .flatMap((group) => group.entries)
      .find((entry) => entry.id === id)?.label ?? ''
  );
}
