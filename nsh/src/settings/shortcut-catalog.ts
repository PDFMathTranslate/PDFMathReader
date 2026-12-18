/** Electron's shortcut catalog and rules (`shared/commands/shortcuts.mjs`) on macOS. No imports, so
 * `tests/node/shortcuts-parity.mjs` checks it against Electron's. */
export interface ElectronShortcut {
  id: string;
  action: string;
  label: string;
  group: string;
  menuId: string;
  defaults: string[];
}
const c = (key: string) => `Command+${key}`;
const raw: [string, string, string, string, string][] = [
  ['settings', 'Settings…', 'File', 'app-settings', ','],
  ['new-window', 'New Window', 'File', 'file-new-window', 'N'],
  ['new-tab', 'New Tab', 'File', 'file-new-tab', 'T'],
  ['reopen-closed-tab', 'Reopen Closed Tab', 'File', 'file-reopen-closed-tab', 'Shift+T'],
  ['open', 'Open PDF…', 'File', 'file-open', 'O'],
  ['close-document', 'Close Document', 'File', 'file-close-document', 'W'],
  ['close-window', 'Close Window', 'File', 'file-close-window', 'Control+W'],
  ['preferences', 'Preference', 'Edit', 'edit-preferences', ''],
  ['page-edit:rotate', 'Rotate Current Page', 'Edit', 'edit-rotate-page', ''],
  ['page-edit:align-width', 'Align Page Widths', 'Edit', 'edit-align-width', ''],
  ['page-edit:align-height', 'Align Page Heights', 'Edit', 'edit-align-height', ''],
  ['generate-toc', 'Generate Table of Contents', 'Edit', 'edit-generate-toc', ''],
  ['search', 'Find…', 'View', 'view-search', 'F'],
  ['translation', 'Show Original / Translation', 'View', 'view-translation', 'R'],
  ['zoom-in', 'Zoom In', 'View', 'view-zoom-in', '='],
  ['zoom-out', 'Zoom Out', 'View', 'view-zoom-out', '-'],
  ['fit-width', 'Fit Width', 'View', 'view-fit-width', '0'],
  ['fit-height', 'Fit Height', 'View', 'view-fit-height', '9'],
  ['sidebar', 'Toggle Sidebar', 'View', 'view-sidebar', 'B'],
  ['annotations', 'Show Highlights and Comments', 'View', 'view-annotations', ''],
  ['crop:toggle', 'Trim Margins', 'View', 'crop-toggle', ''],
  ['crop:interactive', 'Adjust Crop…', 'View', 'crop-interactive', ''],
  ['crop:x:more', 'Crop More Horizontally', 'View', 'crop-x-more', ''],
  ['crop:x:less', 'Crop Less Horizontally', 'View', 'crop-x-less', ''],
  ['crop:y:more', 'Crop More Vertically', 'View', 'crop-y-more', ''],
  ['crop:y:less', 'Crop Less Vertically', 'View', 'crop-y-less', ''],
  ['crop:reset', 'Reset Crop', 'View', 'crop-reset', ''],
  ['layout:vertical', 'Vertical', 'View', 'layout-vertical', ''],
  ['layout:horizontal', 'Horizontal', 'View', 'layout-horizontal', ''],
  ['columns:1', 'One Side', 'View', 'columns-1', '1'],
  ['columns:2', 'Two Sides', 'View', 'columns-2', '2'],
  ['columns:4', 'Quad Side', 'View', 'columns-4', '3'],
  ['toggle-fullscreen', 'Toggle Full Screen', 'View', 'view-fullscreen', 'Control+F'],
  ['page-previous', 'Previous Page', 'navigation', 'go-previous', 'PageUp'],
  ['page-next', 'Next Page', 'navigation', 'go-next', 'PageDown'],
  ['page-first', 'First Page', 'navigation', 'go-first', 'Home'],
  ['page-last', 'Last Page', 'navigation', 'go-last', 'End'],
  ...Array.from(
    { length: 10 },
    (_, i) =>
      [
        `percent:${(i + 1) * 10}`,
        `Go to ${(i + 1) * 10}%`,
        'navigation',
        `go-percent-${(i + 1) * 10}`,
        `Shift+${(i + 1) % 10}`,
      ] as [string, string, string, string, string],
  ),
  [
    'translate-all-pages',
    'Translate All Pages for This Document',
    'Translation',
    'translation-all-pages',
    '',
  ],
  ['force-retranslate', 'Force Retranslate', 'Translation', 'translation-force-retranslate', ''],
  ['language', 'Choose Language…', 'Translation', 'translation-language', 'L'],
  ['kernel', 'Choose Kernel…', 'Translation', 'translation-kernel', 'K'],
  ['previous-tab', 'Show Previous Tab', 'Window', 'window-previous-tab', 'Control+Shift+Tab'],
  ['next-tab', 'Show Next Tab', 'Window', 'window-next-tab', 'Control+Tab'],
  ['compare-translations', 'Compare…', 'Translation', 'translation-compare', ''],
];
export const catalog: ElectronShortcut[] = raw.map(([id, label, group, menuId, key]) => ({
  id,
  action: id,
  label,
  group,
  menuId,
  defaults: key ? (key.startsWith('Control+') ? [key] : [c(key)]) : [],
}));
for (const e of catalog) {
  if (e.id === 'close-window') e.defaults = ['Ctrl+W'];
  if (e.id === 'toggle-fullscreen') e.defaults = ['Command+Control+F'];
  if (e.id === 'zoom-in') e.defaults = [c('='), c('Plus'), c('Shift+Plus')];
  if (e.id === 'page-previous') e.defaults = ['PageUp', 'Shift+Up', 'Shift+Left'];
  if (e.id === 'page-next') e.defaults = ['PageDown', 'Shift+Down', 'Shift+Right'];
  if (e.id === 'page-first') e.defaults = ['Command+Up', 'Home'];
  if (e.id === 'page-last') e.defaults = ['Command+Down', 'End'];
}
/** This app's earlier names of the actions, by which older builds kept their bindings. */
export const aliases: Record<string, string> = {
  newWindow: 'new-window',
  newTab: 'new-tab',
  reopenClosedTab: 'reopen-closed-tab',
  closeDocument: 'close-document',
  closeWindow: 'close-window',
  rotatePage: 'page-edit:rotate',
  alignWidths: 'page-edit:align-width',
  alignHeights: 'page-edit:align-height',
  find: 'search',
  showTranslation: 'translation',
  zoomIn: 'zoom-in',
  zoomOut: 'zoom-out',
  fitWidth: 'fit-width',
  fitHeight: 'fit-height',
  toggleSidebar: 'sidebar',
  onePage: 'columns:1',
  twoPages: 'columns:2',
  fourPages: 'columns:4',
  layoutVertical: 'layout:vertical',
  layoutHorizontal: 'layout:horizontal',
  chooseLanguage: 'language',
  chooseKernel: 'kernel',
  previousTab: 'previous-tab',
  nextTab: 'next-tab',
  forceRetranslate: 'force-retranslate',
};
/** An accelerator as NSH writes it (`mod+shift+n`), from Electron’s (`Command+Shift+N`). */
export const fromElectron = (v: string) =>
  v
    .replaceAll('Command', 'mod')
    .replaceAll('Control', 'ctrl')
    .replaceAll('Shift', 'shift')
    .replaceAll('Alt', 'alt')
    .replaceAll('Plus', 'plus')
    .replaceAll('PageUp', 'pageup')
    .replaceAll('PageDown', 'pagedown')
    .replaceAll('Up', 'up')
    .replaceAll('Down', 'down')
    .replaceAll('Left', 'left')
    .replaceAll('Right', 'right')
    .toLowerCase();
/** An accelerator as Electron keeps it, from NSH’s. */
export const toElectron = (v: string) =>
  normalizeShortcut(
    v
      .split('+')
      .map(
        (x) =>
          ({
            mod: 'Command',
            ctrl: 'Control',
            shift: 'Shift',
            alt: 'Alt',
            plus: 'Plus',
            pageup: 'PageUp',
            pagedown: 'PageDown',
            up: 'Up',
            down: 'Down',
            left: 'Left',
            right: 'Right',
          })[x] ?? (/^[a-z]$/.test(x) ? x.toUpperCase() : x),
      )
      .join('+'),
  );
const keyNames: Record<string, string> = {
  arrowup: 'Up',
  arrowdown: 'Down',
  arrowleft: 'Left',
  arrowright: 'Right',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  delete: 'Delete',
  escape: 'Escape',
  esc: 'Escape',
  plus: 'Plus',
};
export function normalizeShortcut(value: string): string {
  if (typeof value !== 'string' || !value || value.length > 100) throw Error('Invalid shortcut');
  const pieces = value.replace(/\+\+$/, '+Plus').split('+');
  const rawKey = pieces.pop()!;
  const key =
    keyNames[rawKey.toLowerCase()] ??
    (/^[a-z0-9,.;/\[\]\\='`-]$/i.test(rawKey)
      ? rawKey.toUpperCase()
      : /^f(?:[1-9]|1\d|2[0-4])$/i.test(rawKey)
        ? rawKey.toUpperCase()
        : null);
  if (!key) throw Error('Invalid shortcut key');
  const modifiers: string[] = [];
  for (const piece of pieces) {
    const token = piece.toLowerCase();
    const modifier =
      token === 'commandorcontrol' || token === 'cmdorctrl'
        ? 'Command'
        : ['command', 'cmd', 'meta', 'super'].includes(token)
          ? 'Command'
          : ['control', 'ctrl'].includes(token)
            ? 'Control'
            : ['alt', 'option'].includes(token)
              ? 'Alt'
              : token === 'shift'
                ? 'Shift'
                : null;
    if (!modifier || modifiers.includes(modifier)) throw Error('Invalid shortcut modifier');
    modifiers.push(modifier);
  }
  return [...['Command', 'Control', 'Alt', 'Shift'].filter((m) => modifiers.includes(m)), key].join(
    '+',
  );
}
const reserved = (value: string) =>
  [
    'mod+c',
    'mod+x',
    'mod+v',
    'mod+a',
    'mod+z',
    'mod+shift+z',
    'mod+y',
    'mod+q',
    'mod+h',
    'mod+m',
    'mod+shift+h',
    'mod+alt+i',
    'escape',
    'tab',
    'shift+tab',
    'f10',
    'alt+f4',
    'mod+ctrl+f',
  ].includes(value);

/** `overrides` with action `id` bound to `value` (Electron's form; `null` for no key, `undefined` for its default), checked as
 * Electron's `validateShortcutBinding`. Throws when the key is reserved, needs a modifier or is
 * another action's. */
export function withBinding(
  overrides: Record<string, string | null>,
  id: string,
  value: string | null | undefined,
): Record<string, string | null> {
  if (!catalog.some((entry) => entry.id === id)) throw Error('Unknown shortcut action');
  const next = { ...overrides };
  const binding = value ? normalizeShortcut(value) : value;
  if (binding === undefined) delete next[id];
  else next[id] = binding;
  if (binding) {
    const parts = binding.split('+');
    if (
      reserved(fromElectron(binding)) &&
      !(id === 'toggle-fullscreen' && binding === 'Command+Control+F')
    )
      throw Error('Shortcut reserved by the system');
    if (
      !parts.some((part) => ['Command', 'Control', 'Alt'].includes(part)) &&
      !/^(?:F\d+|PageUp|PageDown|Up|Down|Left|Right|Home|End|Space)$/.test(parts.at(-1)!)
    )
      throw Error('Use a modifier for this shortcut');
  }
  const used = new Map<string, string>();
  for (const entry of catalog) {
    const own = Object.hasOwn(next, entry.id) ? next[entry.id] : undefined;
    for (const each of own === null ? [] : own === undefined ? entry.defaults : [own]) {
      const normalized = normalizeShortcut(each);
      const other = used.get(normalized);
      if (other && other !== entry.id)
        throw Error(`Shortcut already in use: ${other === id ? entry.id : other}`);
      used.set(normalized, entry.id);
    }
  }
  return next;
}

/** Whether Electron would load `value` as its `shortcutBindings`. */
export function validShortcutOverrides(value: unknown): value is Record<string, string | null> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  try {
    const overrides = value as Record<string, string | null>;
    for (const [id, binding] of Object.entries(overrides)) {
      if (binding !== null && normalizeShortcut(binding) !== binding) return false;
      withBinding(overrides, id, binding);
    }
    return true;
  } catch {
    return false;
  }
}

/** Saved bindings in Electron's form. A set Electron accepts stays as it is; one an earlier build
 * of this app kept (`{ newTab: 'mod+shift+n' }`) is converted, without the bindings Electron
 * refuses. */
export function electronBindings(saved: unknown): Record<string, string | null> {
  if (validShortcutOverrides(saved)) return { ...saved };
  let result: Record<string, string | null> = {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return result;
  for (const [name, value] of Object.entries(saved)) {
    if (value !== null && typeof value !== 'string') continue;
    try {
      const id = aliases[name] ?? name;
      result = withBinding(result, id, value ? toElectron(value) : null);
    } catch {
      continue;
    }
  }
  return result;
}
