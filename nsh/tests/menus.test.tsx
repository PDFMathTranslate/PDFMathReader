import { describe, expect, test } from 'nsh/test';
import { setPreference } from '../src/settings/preferences';
import { DEFAULT_GENERAL } from '../src/settings/general';
import {
  keystrokeOf,
  recordingShortcut,
  setShortcut,
  shortcutConflict,
} from '../src/settings/shortcuts';
import { menuTemplate } from '../src/shell/menu';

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

  test('File has recents, other apps, annotation export and Close Window', () => {
    const file = submenu('File');
    expect(labels(file)).toEqual([
      'New Window',
      'New Tab',
      'Reopen Closed Tab',
      'Open PDF…',
      'Library',
      'Recent Documents',
      'Continue Reading in Another App',
      'Export Annotations',
      'View Original File in Finder',
      'Close Document',
      'Close Window',
    ]);
    expect(submenu('Recent Documents', file)[0]).toMatchObject({
      label: 'No Recent Documents',
      disabled: true,
    });
    expect(file.find((item) => item.label === 'Export Annotations')!.disabled).toBe(true);
    expect(file.find((item) => item.label === 'Close Window')!.shortcut).toBe('mod+shift+w');
  });

  test('View ends with Pages per Row and Toggle Full Screen', () => {
    const view = submenu('View');
    expect(labels(view)).toContain('Show Original / Translation');
    expect(labels(view)).toContain('Show Highlights and Comments');
    expect(view.at(-1)).toMatchObject({ role: 'toggleFullScreen', label: 'Toggle Full Screen' });
    expect(view.find((item) => item.label === 'Two Sides')!.shortcut).toBe('mod+2');
  });

  test('View has Electron’s Page Crop and Layout submenus, off without a document', () => {
    const crop = submenu('Page Crop', submenu('View'));
    expect(labels(crop)).toEqual([
      'Adjust Crop…',
      'Trim Margins',
      'Crop More Horizontally',
      'Crop Less Horizontally',
      'Crop More Vertically',
      'Crop Less Vertically',
      'Reset Crop',
    ]);
    expect(crop.filter((item) => item.type !== 'separator').every((item) => item.disabled)).toBe(
      true,
    );
    expect(crop.some((item) => item.shortcut)).toBe(false);
    expect(labels(submenu('Layout', submenu('View')))).toEqual(['Vertical', 'Horizontal']);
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

  test('Translation has the option submenus, the translation commands and the choosers', () => {
    const translation = submenu('Translation');
    expect(labels(translation).slice(0, 5)).toEqual([
      'Kernel',
      'Source Language',
      'Target Language',
      'Service Provider',
      'Interface Language',
    ]);
    expect(labels(translation)).toContain('Translate All Pages for This Document');
    expect(labels(translation)).toContain('Force Retranslate');
    expect(translation.find((item) => item.label === 'Choose Language…')!.shortcut).toBe('mod+l');
    expect(translation.find((item) => item.label === 'Choose Kernel…')!.shortcut).toBe('mod+k');
    const kernel = submenu('Kernel', translation);
    expect(kernel.find((item) => item.label === 'Ultra fast')!.checked).toBe(true);
  });

  test('Window has Minimize, Zoom and the tab commands', () => {
    expect(labels(submenu('Window')).slice(0, 4)).toEqual([
      'Minimize',
      'Zoom',
      'Show Previous Tab',
      'Show Next Tab',
    ]);
  });
});

describe('keyboard shortcuts', () => {
  test('a changed shortcut shows in the menus and recording takes them off', () => {
    setPreference('general', DEFAULT_GENERAL);
    setShortcut('newTab', 'mod+shift+n');
    expect(submenu('File').find((item) => item.label === 'New Tab')!.shortcut).toBe('mod+shift+n');
    recordingShortcut.set('open');
    expect(submenu('File').find((item) => item.label === 'New Tab')!.shortcut).toBeUndefined();
    recordingShortcut.set(null);
    setShortcut('newTab', null);
    expect(submenu('File').find((item) => item.label === 'New Tab')!.shortcut).toBe('mod+t');
  });

  test('a removed shortcut leaves its item without one', () => {
    setShortcut('find', '');
    expect(submenu('View').find((item) => item.label === 'Find…')!.shortcut).toBeUndefined();
    setShortcut('find', null);
  });

  test('key presses spell keystrokes; typing keys and reserved ones are refused', () => {
    const press = (key: string, code: string, mods: Partial<Record<string, boolean>> = {}) =>
      keystrokeOf({
        key,
        code,
        modifiers: { control: false, alt: false, shift: false, platform: false, ...mods },
      });
    expect(press('T', 'KeyT', { platform: true, shift: true })).toBe('shift+mod+t');
    expect(press('!', 'Digit1', { platform: true, shift: true })).toBe('shift+mod+1');
    expect(press('a', 'KeyA')).toBeNull();
    expect(press('Shift', 'ShiftLeft', { shift: true })).toBeNull();
    expect(press('q', 'KeyQ', { platform: true })).toBeNull();
    expect(press('F5', 'F5')).toBe('f5');
  });

  test('a keystroke another command uses is a conflict', () => {
    expect(shortcutConflict('newTab', 'mod+o')?.label).toBe('Open…');
    expect(shortcutConflict('open', 'mod+o')).toBeNull();
  });
});
