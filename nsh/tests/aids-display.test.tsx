import { describe, expect, open, test } from 'nsh/test';
import { DEFAULT_DISPLAY, parseDisplay } from '../src/aids/display-options';
import {
  chosenFont,
  documentFamilies,
  documentFontMenu,
  fontMenuValue,
  rememberFont,
} from '../src/aids/documentFonts';
import { DEFAULT_READING_AIDS, parseReadingAids } from '../src/aids/options';

describe('display settings', () => {
  test("saved values are checked against Electron's choices", () => {
    expect(parseDisplay(undefined)).toEqual(DEFAULT_DISPLAY);
    expect(
      parseDisplay({
        accentColor: '#FF2D55',
        appIcon: 'moon',
        reducePadding: true,
        layoutVisible: true,
        windowMode: 'window',
      }),
    ).toEqual({
      accentColor: '#ff2d55',
      appIcon: 'moon',
      reducePadding: true,
      layoutVisible: true,
      windowMode: 'window',
    });
    expect(parseDisplay({ accentColor: 'red', appIcon: 'x', windowMode: 'pane' })).toEqual(
      DEFAULT_DISPLAY,
    );
  });
});

describe('document fonts', () => {
  const labels = {
    default: 'Document font',
    recent: 'Previously used',
    missing: (name: string) => `${name} (not installed)`,
    sans: 'Sans-serif',
    serif: 'Serif',
    mono: 'Monospace',
  };
  const fonts = {
    sans: ['Helvetica', 'PingFang SC'],
    serif: ['Georgia', 'Songti SC'],
    mono: ['Menlo'],
    cjk: ['PingFang SC', 'Songti SC'],
  };

  test("popups list as Electron's documentFontMenu does", () => {
    const menu = documentFontMenu({
      fonts,
      style: 'serif',
      value: 'Gone Font',
      recent: ['Menlo', 'Uninstalled'],
      cjk: false,
      labels,
    });
    expect(menu.map((item) => item.title)).toEqual([
      'Document font',
      'Gone Font (not installed)',
      'Previously used',
      'Menlo',
      'Serif',
      'Georgia',
      'Songti SC',
      'Sans-serif',
      'Helvetica',
      'PingFang SC',
      'Monospace',
      'Menlo',
    ]);
    const cjk = documentFontMenu({
      fonts,
      style: 'sans',
      value: '',
      recent: [],
      cjk: true,
      labels,
    });
    expect(cjk.filter((item) => !item.header).map((item) => item.title)).toEqual([
      'Document font',
      'PingFang SC',
      'Songti SC',
    ]);
    expect(chosenFont('recent:Menlo')).toBe('Menlo');
    expect(chosenFont(fontMenuValue(''))).toBe('');
    expect(chosenFont('section:serif')).toBe(null);
    expect(rememberFont(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], 'C')).toEqual([
      'C',
      'A',
      'B',
      'D',
      'E',
      'F',
      'G',
      'H',
    ]);
  });

  test('the six families go to the renderer serif, sans, mono, then CJK', () => {
    const aids = parseReadingAids({
      originalSerifFont: 'Georgia',
      originalCjkSansFont: 'PingFang SC',
      translatedMonoFont: 'Menlo"',
      recentDocumentFonts: ['Georgia', 'Georgia', 4, 'Menlo'],
    });
    expect(documentFamilies(aids, 'original')).toEqual(['Georgia', '', '', '', 'PingFang SC', '']);
    expect(documentFamilies(aids, 'translated')).toEqual(['', '', 'Menlo', '', '', '']);
    expect(aids.recentDocumentFonts).toEqual(['Georgia', 'Menlo']);
    expect(documentFamilies(DEFAULT_READING_AIDS, 'original').every((name) => !name)).toBe(true);
  });
});

describe('display end to end', () => {
  test('copies with installed fonts, gutters, the accent and paragraph boundaries', async () => {
    const app = await open('./aids-display-harness.tsx', {
      width: 640,
      height: 820,
      platform: 'macos',
    });
    await app.waitFor('id:display-ready', { timeout: 120000 });
    const texts = app.texts();
    const line = (prefix: string) =>
      texts.find((text) => text.startsWith(prefix)) ?? texts.join(' / ');
    expect(line('fonts-')).toBe('fonts-original:true:true');
    expect(line('fonts-missing:')).toBe('fonts-missing:true');
    expect(line('fonts-thumbnail:')).toBe('fonts-thumbnail:true');
    expect(line('fonts-kernel:')).toBe('fonts-kernel:true:true:true');
    expect(line('padding:')).toBe('padding:24/2,0/0');
    expect(line('accent:')).toBe('accent:#007aff,#ff2d55:base');
    expect(app.count('id:paragraph-boundary-1-p1')).toBe(1);
    expect(app.count('id:paragraph-boundary-1-p2')).toBe(1);
  });
});
