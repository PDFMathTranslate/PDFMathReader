import { describe, expect, test } from 'nsh/test';
import { KEY_MAP } from '../src/i18n/generated/key-map';
import {
  loadUiLanguage,
  localeTable,
  resolveUILanguage,
  SUPPORTED_UI_LANGUAGES,
  UI_LANGUAGE_OPTIONS,
  uiLanguage,
  uiLanguageDirection,
  type UiLanguage,
} from '../src/i18n/languages';
import { at } from '../src/aids/strings';
import { INTERFACE_LANGUAGES, parsePreferences, setPreference } from '../src/settings/preferences';
import { t } from '../src/shell/strings';
import { menuText } from '../src/shell/menu-strings';
import { st } from '../src/settings/strings';
import { navText } from '../src/navigation/strings';
import { tr, engineLabel } from '../src/translation/strings';
import { gt } from '../src/gallery/strings';
import { s } from '../src/search/strings';
import { tabText } from '../src/tabs/strings';
import { strings } from '../src/annotations/strings';
import { textActionLabel } from '../src/shell/text-actions';

/** Each module's accessor, by the scope its `localize` call names. */
const ACCESSORS: Partial<Record<string, (key: string) => unknown>> = {
  'shell/strings': (key) => t(key as never),
  'shell/menu-strings': (key) => menuText(key as never),
  'settings/strings': (key) => st(key as never),
  'navigation/strings': (key) => navText(key as never),
  'translation/strings': (key) => tr(key as never),
  'gallery/strings': (key) => gt(key as never),
  'aids/strings': (key) => at(key as never),
  'search/strings': (key) => s(key as never),
  'tabs/strings': (key) => tabText(key as never),
  'annotations/strings': (key) =>
    key.split('.').reduce<unknown>((value, part) => (value as never)?.[part], strings()),
  'shell/text-actions': (key) => textActionLabel(key as never),
};

/** The strings that read the same in every language: names, and a line of placeholders. */
const UNTRANSLATED = [
  'shell/strings.appName',
  'settings/strings.liquidGlass',
  'translation/strings.versionLine',
];

/** Shows the interface in `language`, its strings read. */
async function show(language: UiLanguage) {
  setPreference('interfaceLanguage', language);
  await loadUiLanguage(language);
  expect(uiLanguage()).toBe(language);
}

const scopeOf = (id: string) => id.slice(0, id.indexOf('.'));
const pathOf = (id: string) => id.slice(id.indexOf('.') + 1);

describe('interface languages', () => {
  test('the picker offers Electron’s choices, System language first', () => {
    expect(INTERFACE_LANGUAGES.length).toBe(17);
    expect(INTERFACE_LANGUAGES[0]).toBe('system');
    expect(SUPPORTED_UI_LANGUAGES.length).toBe(16);
    expect(UI_LANGUAGE_OPTIONS.map((option) => option.englishName)).toEqual(
      [...UI_LANGUAGE_OPTIONS.map((option) => option.englishName)].sort((a, b) =>
        a.localeCompare(b, 'en'),
      ),
    );
    expect(UI_LANGUAGE_OPTIONS.find((option) => option.value === 'ja')!.label).toBe('日本語');
  });

  test('the system language resolves as Electron’s resolveUILanguage', () => {
    expect(resolveUILanguage('system', 'zh-Hant-TW')).toBe('zh-TW');
    expect(resolveUILanguage('system', 'zh_HK')).toBe('zh-TW');
    expect(resolveUILanguage('system', 'zh-Hans-CN')).toBe('zh-CN');
    expect(resolveUILanguage('system', 'ar-EG')).toBe('arz');
    expect(resolveUILanguage('system', 'ar-SA')).toBe('ar');
    expect(resolveUILanguage('system', 'de-AT')).toBe('de');
    expect(resolveUILanguage('system', 'it-IT')).toBe('en');
    expect(resolveUILanguage('fr', 'ja-JP')).toBe('fr');
    expect(resolveUILanguage('xx', 'ja-JP')).toBe('en');
    expect(['ar', 'arz', 'ur'].map((code) => uiLanguageDirection(code as never))).toEqual([
      'rtl',
      'rtl',
      'rtl',
    ]);
    expect(uiLanguageDirection('he' as never)).toBe('ltr');
  });

  test('the old Chinese choice becomes Simplified Chinese', () => {
    expect(parsePreferences({ interfaceLanguage: 'zh' }).interfaceLanguage).toBe('zh-CN');
    expect(parsePreferences({ interfaceLanguage: 'tlh' }).interfaceLanguage).toBe('en');
  });

  test('every NSH string resolves in every language, none of them by falling back', async () => {
    const ids = Object.keys(KEY_MAP);
    expect(ids.length).toBeGreaterThan(800);
    const mapped = ids.filter((id) => KEY_MAP[id]).length;
    expect(mapped / ids.length).toBeGreaterThan(0.8);
    for (const language of SUPPORTED_UI_LANGUAGES) {
      await show(language);
      const table = localeTable(language);
      const own = language === 'en' || language === 'zh-CN';
      for (const id of ids) {
        const expected = table[id];
        const access = ACCESSORS[scopeOf(id)];
        const value = access?.(pathOf(id));
        if (access && typeof value !== 'string')
          throw new Error(`${id} has no text in ${language}`);
        if (own || value === '') continue;
        if (!expected && access) throw new Error(`${id} falls back to English in ${language}`);
        if (!access && expected === undefined) throw new Error(`${id} is missing in ${language}`);
        if (access && !/\{\w+\}/.test(expected) && value !== expected)
          throw new Error(`${id} in ${language}: ${value} ≠ ${expected}`);
      }
    }
    await show('en');
  });

  test('the strings Electron lacks are translated, names aside', async () => {
    const own = Object.keys(KEY_MAP).filter((id) => KEY_MAP[id] === null);
    await show('en');
    const english = Object.fromEntries(
      own.map((id) => [id, ACCESSORS[scopeOf(id)]?.(pathOf(id))] as const),
    );
    for (const language of ['zh-TW', 'ja', 'ko', 'ru', 'ar', 'arz', 'bn', 'hi', 'ur'] as const) {
      await loadUiLanguage(language);
      const table = localeTable(language);
      for (const id of own) {
        if (UNTRANSLATED.includes(id) || english[id] === '') continue;
        if (!table[id] || !/[^\x00-\u024f\u2000-\u206f]/.test(table[id]))
          throw new Error(`${id} is not translated in ${language}: ${table[id]}`);
      }
    }
  });

  test('a language shows once its strings are read, the one before it until then', async () => {
    await show('de');
    setPreference('interfaceLanguage', 'fr');
    if (!localeTable('fr')['shell/strings.zoomIn']) expect(uiLanguage()).toBe('de');
    await show('fr');
    expect(t('zoomIn')).toBe(localeTable('fr')['shell/strings.zoomIn']);
    setPreference('interfaceLanguage', 'zh-CN');
    expect(uiLanguage()).toBe('zh-CN');
    await show('en');
  });

  test('a few strings read as Electron shows them', async () => {
    await show('de');
    expect(t('zoomIn')).toBe('Vergrößern');
    expect(engineLabel('pdf_inspector')).toBe(
      localeTable('de')['translation/strings#engines.pdf_inspector'],
    );
    await show('ja');
    expect(st('systemLanguage')).toBe('システム言語');
    await show('ar');
    expect(t('search')).toBe('البحث في المستند');
    await show('zh-CN');
    expect(t('search')).toBe('搜索文档');
    await show('en');
    expect(t('search')).toBe('Search document');
  });
});
