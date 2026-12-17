import { type LocaleTable, localeTable, type UiLanguage, uiLanguage } from './languages';

/** `value` with each string at `path` under `scope` taken from `table`, the English kept where it
 * has none; arrays and objects are walked, anything else (a function) stays as it is. */
function translate<T>(value: T, table: LocaleTable, id: string): T {
  if (typeof value === 'string') return (table[id] ?? value) as T;
  if (Array.isArray(value))
    return value.map((item, index) => translate(item, table, `${id}.${index}`)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, translate(item, table, `${id}.${key}`)]),
    ) as T;
  return value;
}

/** One module's words in the interface language: its own Simplified Chinese and English tables,
 * and for the other languages the English table with each string the generator matched to
 * Electron's locale files, or translated in `scripts/i18n-overlay/`, replaced
 * (`scripts/gen-i18n.mjs`); a string a table lacks stays English, as Electron's `t()` falls back. `scope` is the module's path under `src/`. */
export function localize<T>(scope: string, zh: T, en: T): () => T {
  const cache = new Map<UiLanguage, T>();
  return () => {
    const language = uiLanguage();
    if (language === 'en') return en;
    if (language === 'zh-CN') return zh;
    let table = cache.get(language);
    if (!table) {
      table = translate(en, localeTable(language), scope);
      cache.set(language, table);
    }
    return table;
  };
}

/** Whether `value` is a `{ zh, en }` pair of `localizePairs`. */
function isPair(value: unknown): value is { zh: unknown; en: unknown } {
  return !!value && typeof value === 'object' && 'zh' in value && 'en' in value;
}

type Paired<T> = T extends { zh: infer Z; en: unknown }
  ? Z
  : T extends object
    ? { [K in keyof T]: Paired<T[K]> }
    : T;

/** `localize` for a tree whose leaves are `{ zh, en }` pairs (labels by engine, option texts by
 * id): each pair becomes its value in the interface language. */
export function localizePairs<T extends object>(scope: string, tree: T): () => Paired<T> {
  const cache = new Map<UiLanguage, Paired<T>>();
  const pick = (value: unknown, language: UiLanguage, table: LocaleTable, id: string): unknown => {
    if (isPair(value))
      return language === 'zh-CN'
        ? value.zh
        : language === 'en'
          ? value.en
          : translate(value.en, table, id);
    if (value && typeof value === 'object' && !Array.isArray(value))
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          pick(item, language, table, `${id}.${key}`),
        ]),
      );
    return value;
  };
  return () => {
    const language = uiLanguage();
    let table = cache.get(language);
    if (!table) {
      table = pick(tree, language, localeTable(language), scope) as Paired<T>;
      cache.set(language, table);
    }
    return table;
  };
}
