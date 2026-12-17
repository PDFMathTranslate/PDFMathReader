import { computed, effect, locale, signal, untracked } from 'nsh';
import { preferences } from '../settings/preferences';
import { LOCALE_FILES } from './generated/locales';
import { SUPPORTED_UI_LANGUAGES, UI_LANGUAGE_OPTIONS, type UiLanguage } from './generated/options';

export { SUPPORTED_UI_LANGUAGES, UI_LANGUAGE_OPTIONS, type UiLanguage } from './generated/options';

/** Electron's `resolveUILanguage`: a chosen language as it is; with `system`, Chinese by script
 * or region (Hant, TW, HK and MO are Traditional), Egyptian Arabic for `ar-EG`, else the system
 * language's base when it is one of the app's, else English. */
export function resolveUILanguage(choice: string, systemLocale: string): UiLanguage {
  if (choice !== 'system')
    return (SUPPORTED_UI_LANGUAGES as readonly string[]).includes(choice)
      ? (choice as UiLanguage)
      : 'en';
  const code = String(systemLocale).replaceAll('_', '-').toLowerCase();
  const base = code.split('-')[0];
  if (base === 'zh') return /(?:^|-)(hant|tw|hk|mo)(?:-|$)/.test(code) ? 'zh-TW' : 'zh-CN';
  if (code === 'ar-eg' || code.startsWith('ar-eg-')) return 'arz';
  return (SUPPORTED_UI_LANGUAGES as readonly string[]).includes(base) ? (base as UiLanguage) : 'en';
}

/** Electron's `uiLanguageDirection`: Arabic, Egyptian Arabic and Urdu lay out right to left. */
export function uiLanguageDirection(code: UiLanguage): 'rtl' | 'ltr' {
  return code === 'ar' || code === 'arz' || code === 'ur' ? 'rtl' : 'ltr';
}

/** A language's strings by NSH id (`scope.path`). */
export type LocaleTable = Record<string, string>;

/** The string tables read so far. English and Simplified Chinese are the modules' own and need
 * none. */
const tables = signal<Partial<Record<UiLanguage, LocaleTable>>>({});

const loading = new Map<UiLanguage, Promise<void>>();

/** A language's table once it is read; empty before that, and for English and Simplified Chinese. */
export function localeTable(code: UiLanguage): LocaleTable {
  return tables()[code] ?? {};
}

/** Electron's `loadUILanguage`: reads the language's table from the app's files, once. Resolves at
 * once for a language that needs none; a failed read rejects and the next call tries again. */
export function loadUiLanguage(code: UiLanguage): Promise<void> {
  const file = LOCALE_FILES[code];
  if (!file || untracked(tables)[code]) return Promise.resolve();
  let request = loading.get(code);
  if (!request) {
    request = fetch(file)
      .then((response) => response.json())
      .then((table) => tables.update((known) => ({ ...known, [code]: table as LocaleTable })))
      .finally(() => loading.delete(code));
    loading.set(code, request);
  }
  return request;
}

/** The language chosen in Settings › Appearance, or with "System language" the system's, resolved
 * as Electron does. */
const chosenLanguage = computed<UiLanguage>(() =>
  resolveUILanguage(preferences().interfaceLanguage, locale()),
);

effect(() => {
  const language = chosenLanguage();
  loadUiLanguage(language).catch((error) =>
    console.warn(`Could not load the ${language} interface language`, error),
  );
});

/** The language shown before the chosen one's table is read. */
let presented: UiLanguage = 'en';

/** The interface language: the chosen one once its strings are read. Until then, and when the read
 * fails, the language shown before it, English at launch, as Electron's `setUILanguage`. */
export const uiLanguage = computed<UiLanguage>(() => {
  const language = chosenLanguage();
  if (!LOCALE_FILES[language] || tables()[language]) presented = language;
  return presented;
});

/** The interface's layout direction, which the windows' root views take. */
export const uiDirection = computed(() => uiLanguageDirection(uiLanguage()));

/** The interface language as a BCP 47 tag for `Intl` formatting. */
export const uiLocaleTag = computed(() => uiLanguage());

/** A language's own name, as Electron's language pop-up and menu list it. */
export function uiLanguageLabel(code: UiLanguage): string {
  return UI_LANGUAGE_OPTIONS.find((option) => option.value === code)?.label ?? code;
}
