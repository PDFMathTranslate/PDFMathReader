import { describe, expect, test } from 'nsh/test';
import { loadUiLanguage } from '../src/i18n/languages';
import { setPreference } from '../src/settings/preferences';
import {
  keystrokeOf,
  key,
  recordingShortcut,
  restoreShortcut,
  shortcutGroups,
  setShortcut,
} from '../src/settings/shortcuts';
import { catalog } from '../src/settings/shortcut-catalog';
import { menuTemplate } from '../src/shell/menu';
import { setDisplay } from '../src/aids/display';
import { libraryEntryMenu } from '../src/LibraryView';
import { detectEmails, detectLinks, linkLabel, paraphrasePrompt } from '../src/shell/text-actions';

type Item = {
  label?: string;
  role?: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  submenu?: readonly (Item | false | null | undefined)[];
  type?: string;
};

function menus(): Item[] {
  return menuTemplate() as unknown as Item[];
}

function submenu(label: string, items: Item[] = menus()): Item[] {
  const found = items.find((item) => item && item.label === label);
  expect(found).toBeDefined();
  return (found!.submenu ?? []).filter(Boolean) as Item[];
}

function labels(items: Item[]): string[] {
  return items
    .filter((item) => item.type !== 'separator')
    .map((item) => item.label ?? item.role ?? '');
}

describe('the menu bar', () => {
  test('has Electron’s menus in order', () => {
    expect(menus().map((item) => item.label)).toEqual([
      'PDFMathReader',
      'File',
      'Edit',
      'View',
      'Go',
      'Translation',
      'Window',
    ]);
    expect(labels(submenu('PDFMathReader'))).toContain('About PDFMathReader');
    expect(labels(submenu('PDFMathReader'))).toContain('Quit PDFMathReader');
  });

  test('File has Electron’s items in order, recents inline, with ⌃W for Close Window', () => {
    setDisplay('windowMode', 'window');
    const file = submenu('File');
    expect(file.map((item) => (item.type === 'separator' ? '—' : item.label))).toEqual([
      'New Window',
      'Open PDF…',
      'Library',
      '—',
      'Recent Documents',
      'No Recent Documents',
      '—',
      'Continue Reading in Another App',
      'Export Annotations',
      '—',
      'View Original File in Finder',
      'View Translated File in Finder',
      'AirDrop Original File',
      'AirDrop Translated File',
      '—',
      'Close Document',
      'Close Window',
    ]);
    expect(file.find((item) => item.label === 'Recent Documents')!.disabled).toBe(true);
    expect(file.find((item) => item.label === 'No Recent Documents')!.disabled).toBe(true);
    for (const label of [
      'Continue Reading in Another App',
      'Export Annotations',
      'View Original File in Finder',
      'View Translated File in Finder',
      'AirDrop Original File',
      'AirDrop Translated File',
    ])
      expect(file.find((item) => item.label === label)!.disabled).toBe(true);
    expect(file.find((item) => item.label === 'Close Window')!.shortcut).toBe('ctrl+w');
    expect(file.find((item) => item.label === 'Close Document')!.shortcut).toBe('mod+w');
  });

  test('New Tab and Reopen Closed Tab follow New Window in tab mode', () => {
    setDisplay('windowMode', 'tabs');
    expect(labels(submenu('File')).slice(0, 4)).toEqual([
      'New Window',
      'New Tab',
      'Reopen Closed Tab',
      'Open PDF…',
    ]);
    setDisplay('windowMode', 'window');
  });

  test('Edit is Preference, the edit roles, the page edits and Generate Table of Contents', () => {
    const edit = submenu('Edit');
    expect(
      edit.map((item) => (item.type === 'separator' ? '—' : (item.label ?? item.role))),
    ).toEqual([
      'Preference',
      '—',
      'Undo',
      'Redo',
      '—',
      'cut',
      'Copy',
      'paste',
      'selectAll',
      '—',
      'Rotate Current Page',
      'Align Page Widths',
      'Align Page Heights',
      '—',
      'Generate Table of Contents',
    ]);
    expect(edit.at(-1)!.disabled).toBe(true);
  });

  test('View follows Electron’s order with inline Layout and Pages per Row', () => {
    const view = submenu('View');
    expect(view.map((item) => (item.type === 'separator' ? '—' : item.label))).toEqual([
      'Find…',
      'Show Original / Translation',
      'Zoom In',
      'Zoom Out',
      'Fit Width',
      'Fit Height',
      'Toggle Sidebar',
      '—',
      'Show Highlights and Comments',
      'Page Crop',
      'Page Gallery',
      '—',
      'Layout',
      'Vertical',
      'Horizontal',
      '—',
      'Pages per Row',
      'One Side',
      'Two Sides',
      'Quad Side',
      '—',
      'Toggle Full Screen',
    ]);
    for (const label of [
      'Show Original / Translation',
      'Fit Width',
      'Fit Height',
      'Toggle Sidebar',
    ])
      expect(view.find((item) => item.label === label)!.checked).toBeUndefined();
    expect(view.find((item) => item.label === 'Layout')!.disabled).toBe(true);
    expect(view.find((item) => item.label === 'Vertical')).toMatchObject({ checked: true });
    expect(view.find((item) => item.label === 'Vertical')!.disabled).toBeFalsy();
    expect(view.find((item) => item.label === 'One Side')).toMatchObject({
      checked: true,
      shortcut: 'mod+1',
    });
    expect(view.find((item) => item.label === 'Quad Side')!.shortcut).toBe('mod+3');
    expect(view.at(-1)).toMatchObject({ role: 'toggleFullScreen', label: 'Toggle Full Screen' });
    expect(view.find((item) => item.label === 'Two Sides')!.shortcut).toBe('mod+2');
  });

  test('View has Electron’s Page Crop submenu; without a document only its steps stay on', () => {
    const crop = submenu('Page Crop', submenu('View'));
    expect(crop.map((item) => (item.type === 'separator' ? '—' : item.label))).toEqual([
      'Adjust Crop…',
      '—',
      'Trim Margins',
      '—',
      'Crop More Horizontally',
      'Crop Less Horizontally',
      'Crop More Vertically',
      'Crop Less Vertically',
      'Reset Crop',
    ]);
    const off = crop.filter((item) => item.disabled).map((item) => item.label);
    expect(off).toEqual(['Adjust Crop…', 'Trim Margins']);
    expect(crop.some((item) => item.shortcut)).toBe(false);
  });

  test('Go has the pages and Go to 10% … 100% with ⌘⇧1 … ⌘⇧0', () => {
    const go = submenu('Go');
    expect(labels(go).slice(0, 4)).toEqual([
      'Previous Page',
      'Next Page',
      'First Page',
      'Last Page',
    ]);
    expect(go.find((item) => item.label === 'Go to 10%')!.shortcut).toBe('mod+shift+1');
    expect(go.find((item) => item.label === 'Go to 100%')!.shortcut).toBe('mod+shift+0');
    expect(go.every((item) => item.type === 'separator' || item.disabled)).toBe(true);
  });

  test('Translation follows Electron’s order, Compare… last of its items', () => {
    const translation = submenu('Translation');
    expect(labels(translation)).toEqual([
      'Kernel',
      'Source Language',
      'Target Language',
      'Service Provider',
      'Interface Language',
      'Translate All Pages for This Document',
      'Stop All Tasks in Progress',
      'Resume Translation',
      'Force Retranslate',
      'Choose Language…',
      'Choose Kernel…',
      'Share Kernels with iPhone and iPad…',
      'Compare…',
      'Comparison Mode',
      'Paragraph Details…',
    ]);
    expect(translation.find((item) => item.label === 'Choose Language…')!.shortcut).toBe('mod+l');
    expect(translation.find((item) => item.label === 'Choose Kernel…')!.shortcut).toBe('mod+k');
    const kernel = submenu('Kernel', translation);
    expect(kernel.find((item) => item.label === 'Ultra fast')!.checked).toBe(true);
  });

  test('Window has the tab commands in tab mode only', () => {
    setDisplay('windowMode', 'window');
    expect(labels(submenu('Window'))).toEqual(['Minimize', 'Zoom']);
    setDisplay('windowMode', 'tabs');
    expect(labels(submenu('Window'))).toEqual([
      'Minimize',
      'Zoom',
      'Show Previous Tab',
      'Show Next Tab',
      'Move Tab to New Window',
      'Merge All Windows',
    ]);
    expect(submenu('Window').find((item) => item.label === 'Show Next Tab')!.shortcut).toBe(
      'ctrl+tab',
    );
    setDisplay('windowMode', 'window');
  });
});

describe('the menu bar in Chinese', () => {
  test('uses Electron’s zh-CN labels', () => {
    setPreference('interfaceLanguage', 'zh-CN');
    setDisplay('windowMode', 'tabs');
    expect(menus().map((item) => item.label)).toEqual([
      'PDFMathReader',
      '文件',
      '编辑',
      '显示',
      '前往',
      '翻译',
      '窗口',
    ]);
    expect(labels(submenu('文件'))).toEqual([
      '新建窗口',
      '新建标签页',
      '重新打开关闭的标签页',
      '打开 PDF…',
      '资料库',
      '最近文档',
      '暂无最近文档',
      '在其他应用中继续阅读',
      '导出批注',
      '在 Finder 中显示原始文件',
      '在 Finder 中显示翻译文件',
      '隔空投送原始文件',
      '隔空投送翻译文件',
      '关闭文档',
      '关闭窗口',
    ]);
    expect(labels(submenu('显示')).slice(0, 7)).toEqual([
      '查找…',
      '显示原文 / 译文',
      '放大',
      '缩小',
      '适合宽度',
      '适合高度',
      '切换侧边栏',
    ]);
    expect(labels(submenu('窗口'))).toEqual([
      '最小化',
      '缩放',
      '显示上一个标签页',
      '显示下一个标签页',
      '将标签页移到新窗口',
      '合并所有窗口',
    ]);
    setPreference('interfaceLanguage', 'en');
    setDisplay('windowMode', 'window');
  });
});

describe('context menus', () => {
  test('a recent document’s menu is Electron’s', () => {
    const entry = { id: 'x', title: 'Paper', pageCount: 1, openedAt: 0 };
    const items = libraryEntryMenu(entry) as unknown as Item[];
    expect(items.map((item) => (item.type === 'separator' ? '—' : item.label))).toEqual([
      'Open',
      'Open in New Window',
      'Pin',
      'Remove from Recents',
      '—',
      'Copy File Location',
      'Reveal in Finder',
      '—',
      'View Translation Status',
      '—',
      'Clear Translation Cache',
    ]);
    const pinned = libraryEntryMenu({ ...entry, pinned: true }) as unknown as Item[];
    expect(pinned[2].label).toBe('Unpin');
  });

  test('selected text yields Electron’s links and e-mail addresses', () => {
    expect(detectLinks('see https://doi.\norg/10.1073/pnas.1 and www.example.com.')).toEqual([
      'https://doi.org/10.1073/pnas.1',
      'https://www.example.com/',
    ]);
    expect(detectLinks('doi:10.1000/xyz123')).toEqual(['https://doi.org/10.1000/xyz123']);
    expect(detectEmails('Mail Ann@Example.COM or ann@example.com.')).toEqual([
      'Ann@example.com',
      'ann@example.com',
    ]);
    expect(linkLabel('https://www.example.com/')).toBe('example.com');
    expect(paraphrasePrompt('A passage.')).toContain('Passage:\nA passage.');
  });
});

describe('keyboard shortcuts', () => {
  test('a changed shortcut shows in the menus and recording takes them off', () => {
    setDisplay('windowMode', 'tabs');
    setShortcut('newTab', 'mod+shift+n');
    expect(submenu('File').find((item) => item.label === 'New Tab')!.shortcut).toBe('mod+shift+n');
    recordingShortcut.set('open');
    expect(submenu('File').find((item) => item.label === 'New Tab')!.shortcut).toBeUndefined();
    recordingShortcut.set(null);
    restoreShortcut('newTab');
    expect(submenu('File').find((item) => item.label === 'New Tab')!.shortcut).toBe('mod+t');
    setDisplay('windowMode', 'window');
  });

  test('a removed shortcut leaves its item without one', () => {
    setShortcut('find', null);
    expect(submenu('View').find((item) => item.label === 'Find…')!.shortcut).toBeUndefined();
    restoreShortcut('find');
  });

  test('key presses spell keystrokes; a typing key is none', () => {
    const press = (key: string, code: string, mods: Partial<Record<string, boolean>> = {}) =>
      keystrokeOf({
        key,
        code,
        modifiers: { control: false, alt: false, shift: false, platform: false, ...mods },
      });
    expect(press('T', 'KeyT', { platform: true, shift: true })).toBe('mod+shift+t');
    expect(press('!', 'Digit1', { platform: true, shift: true })).toBe('mod+shift+1');
    expect(press('a', 'KeyA')).toBeNull();
    expect(press('Shift', 'ShiftLeft', { shift: true })).toBeNull();
    expect(press('F5', 'F5')).toBe('f5');
  });

  test('every command is named in the interface language', async () => {
    const names = () => shortcutGroups().flatMap((group) => group.entries.map((e) => e.label));
    const english = names();
    expect(english).toEqual(
      shortcutGroups().flatMap((group) =>
        group.entries.map((e) => catalog.find((item) => item.id === e.id)!.label),
      ),
    );
    setPreference('interfaceLanguage', 'zh-CN');
    const chinese = names();
    setPreference('interfaceLanguage', 'en');
    expect(english.filter((name) => chinese.includes(name))).toEqual([]);
  });

  test('a key another command uses, or the system keeps, is refused', () => {
    expect(() => setShortcut('new-tab', 'mod+o')).toThrow('Shortcut already in use: open');
    expect(() => setShortcut('new-tab', 'mod+q')).toThrow('reserved');
    expect(key('new-tab')).toBe('mod+t');
  });
});

describe('the menu bar in Electron’s other languages', () => {
  const cases: [string, string[], string, string][] = [
    ['ja', ['ファイル', '編集', '表示', '移動', '翻訳', 'ウインドウ'], '表示', '拡大'],
    [
      'de',
      ['Ablage', 'Bearbeiten', 'Darstellung', 'Gehe zu', 'Übersetzung', 'Fenster'],
      'Darstellung',
      'Vergrößern',
    ],
    ['ar', ['ملف', 'تحرير', 'عرض', 'انتقال', 'الترجمة', 'نافذة'], 'عرض', 'تكبير'],
  ];
  for (const [language, tops, view, zoomIn] of cases)
    test(`uses menuLabel’s ${language} labels`, async () => {
      setPreference('interfaceLanguage', language as never);
      await loadUiLanguage(language as never);
      expect(menus().map((item) => item.label)).toEqual(['PDFMathReader', ...tops]);
      expect(labels(submenu(view))).toContain(zoomIn);
      setPreference('interfaceLanguage', 'en');
    });
});
