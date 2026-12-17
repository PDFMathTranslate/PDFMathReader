import { t } from '../shell/strings';
import { tabText } from '../tabs/strings';
import { st } from './strings';

/** The app's keyboard shortcuts, as the menus and key bindings use them. */
export const KEYS = {
  newTab: 'mod+t',
  reopenClosedTab: 'mod+shift+t',
  open: 'mod+o',
  library: 'mod+shift+l',
  closeDocument: 'mod+w',
  settings: 'mod+,',
  undo: 'mod+z',
  redo: 'mod+shift+z',
  copy: 'mod+c',
  paste: 'mod+v',
  duplicate: 'mod+d',
  selectAll: 'mod+a',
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
  previousTab: 'ctrl+shift+tab',
  nextTab: 'ctrl+tab',
  nextMatch: 'mod+g',
  previousMatch: 'mod+shift+g',
} as const;

export interface ShortcutGroup {
  title: string;
  /** `range`: the first and last of a run of keys (⌘1–⌘8), else alternatives. */
  entries: { label: string; keys: string[]; range?: boolean }[];
}

/** What Settings › Keyboard Shortcuts lists, grouped as the menus are, in the interface
 * language. `keys` are keystrokes as `KEYS` writes them. */
export function shortcutGroups(): ShortcutGroup[] {
  return [
    {
      title: t('file'),
      entries: [
        { label: tabText('newTab'), keys: [KEYS.newTab] },
        { label: tabText('reopenClosedTab'), keys: [KEYS.reopenClosedTab] },
        { label: t('open'), keys: [KEYS.open] },
        { label: t('library'), keys: [KEYS.library] },
        { label: tabText('closeDocument'), keys: [KEYS.closeDocument] },
        { label: t('preferences'), keys: [KEYS.settings] },
      ],
    },
    {
      title: t('edit'),
      entries: [
        { label: t('undo'), keys: [KEYS.undo] },
        { label: t('redo'), keys: [KEYS.redo] },
        { label: t('copy'), keys: [KEYS.copy] },
        { label: t('paste'), keys: [KEYS.paste] },
        { label: t('duplicate'), keys: [KEYS.duplicate] },
        { label: t('selectAll'), keys: [KEYS.selectAll] },
      ],
    },
    {
      title: t('view'),
      entries: [
        { label: t('toggleSidebar'), keys: [KEYS.toggleSidebar] },
        { label: t('showTranslation'), keys: [KEYS.showTranslation] },
        { label: t('find'), keys: [KEYS.find] },
        { label: t('zoomIn'), keys: [KEYS.zoomIn] },
        { label: t('zoomOut'), keys: [KEYS.zoomOut] },
        { label: t('actualSize'), keys: [KEYS.fitWidth] },
        { label: t('fitHeight'), keys: [KEYS.fitHeight] },
        { label: `${t('pagesPerRow')}: ${t('oneSide')}`, keys: [KEYS.onePage] },
        { label: `${t('pagesPerRow')}: ${t('twoSides')}`, keys: [KEYS.twoPages] },
        { label: `${t('pagesPerRow')}: ${t('quadSide')}`, keys: [KEYS.fourPages] },
      ],
    },
    {
      title: tabText('window'),
      entries: [
        { label: tabText('showPreviousTab'), keys: [KEYS.previousTab] },
        { label: tabText('showNextTab'), keys: [KEYS.nextTab] },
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
