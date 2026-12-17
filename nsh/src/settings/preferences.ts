import { computed, setColorScheme, signal, Storage } from 'nsh';
import { Keychain } from 'pdf-native';

/** Translation languages by the names the backend's routes take, each with
 * its own name. The order is the Electron app's (`shared/translation/languages.mjs`). */
export const LANGUAGES = [
  { name: 'Simplified Chinese', label: '简体中文' },
  { name: 'Traditional Chinese', label: '繁體中文' },
  { name: 'English', label: 'English' },
  { name: 'Japanese', label: '日本語' },
  { name: 'Korean', label: '한국어' },
  { name: 'French', label: 'Français' },
  { name: 'German', label: 'Deutsch' },
  { name: 'Spanish', label: 'Español' },
  { name: 'Russian', label: 'Русский' },
  { name: 'Italian', label: 'Italiano' },
  { name: 'Portuguese', label: 'Português' },
  { name: 'Brazilian Portuguese', label: 'Português (Brasil)' },
  { name: 'Traditional Chinese (Hong Kong)', label: '繁體中文（香港）' },
  { name: 'Polish', label: 'Polski' },
  { name: 'Dutch', label: 'Nederlands' },
  { name: 'Ukrainian', label: 'Українська' },
  { name: 'Czech', label: 'Čeština' },
  { name: 'Romanian', label: 'Română' },
  { name: 'Hungarian', label: 'Magyar' },
  { name: 'Slovak', label: 'Slovenčina' },
  { name: 'Croatian', label: 'Hrvatski' },
  { name: 'Slovenian', label: 'Slovenščina' },
  { name: 'Bulgarian', label: 'Български' },
  { name: 'Serbian', label: 'Српски' },
  { name: 'Greek', label: 'Ελληνικά' },
  { name: 'Swedish', label: 'Svenska' },
  { name: 'Danish', label: 'Dansk' },
  { name: 'Norwegian', label: 'Norsk' },
  { name: 'Finnish', label: 'Suomi' },
  { name: 'Icelandic', label: 'Íslenska' },
  { name: 'Estonian', label: 'Eesti' },
  { name: 'Latvian', label: 'Latviešu' },
  { name: 'Lithuanian', label: 'Lietuvių' },
  { name: 'Turkish', label: 'Türkçe' },
  { name: 'Vietnamese', label: 'Tiếng Việt' },
  { name: 'Indonesian', label: 'Bahasa Indonesia' },
  { name: 'Malay', label: 'Bahasa Melayu' },
  { name: 'Filipino', label: 'Filipino' },
  { name: 'Thai', label: 'ไทย' },
  { name: 'Catalan', label: 'Català' },
  { name: 'Irish', label: 'Gaeilge' },
  { name: 'Albanian', label: 'Shqip' },
  { name: 'Afrikaans', label: 'Afrikaans' },
  { name: 'Swahili', label: 'Kiswahili' },
  { name: 'Armenian', label: 'Հայերեն' },
  { name: 'Georgian', label: 'ქართული' },
  { name: 'Mongolian', label: 'Монгол' },
  { name: 'Arabic', label: 'العربية' },
  { name: 'Hebrew', label: 'עברית' },
  { name: 'Hindi', label: 'हिन्दी' },
  { name: 'Persian', label: 'فارسی' },
] as const;

/** Translation kernels, as Electron's kernel mode switcher lists them. Fast and Precise are the
 * Python kernels: a stored choice of one is kept while it is not installed, and translations use
 * `pdf_inspector` until it is (`activeEngine` in `translation/engines.ts`). */
export const ENGINES = ['pdf_inspector', 'pdf_math_fast', 'pdf_math_precise'] as const;
export type Engine = (typeof ENGINES)[number];
export const SUPPORTED_ENGINES: readonly Engine[] = ENGINES;

/** The services `/api/translate` takes for `pdf_inspector`
 * (`server/translation/provider-runtime.mjs`). ChatGPT Subscription needs the
 * Electron app's sign-in, so it is listed but cannot be chosen. */
export const SERVICES = [
  'auto',
  'siliconflow-free',
  'apple-local',
  'openai',
  'chatgpt-subscription',
] as const;
export type Service = (typeof SERVICES)[number];
export const SUPPORTED_SERVICES: readonly Service[] = [
  'auto',
  'siliconflow-free',
  'apple-local',
  'openai',
];

export const TRANSLATION_MODES = ['full', 'reading', 'reading-ahead'] as const;
export type TranslationMode = (typeof TRANSLATION_MODES)[number];
/** Whole-document translation needs pages the reader has not laid out yet,
 * which the scheduler cannot reach. */
export const SUPPORTED_TRANSLATION_MODES: readonly TranslationMode[] = ['reading', 'reading-ahead'];

export const INTERACTION_MODES = ['reading', 'comparison'] as const;
export type InteractionMode = (typeof INTERACTION_MODES)[number];
/** The reader has no side-by-side comparison view yet. */
export const SUPPORTED_INTERACTION_MODES: readonly InteractionMode[] = ['reading'];

export const DOCUMENT_OPEN_MODES = ['translation', 'original', 'manual'] as const;
export type DocumentOpenMode = (typeof DOCUMENT_OPEN_MODES)[number];

export const APPEARANCES = ['light', 'dark', 'system'] as const;
export type Appearance = (typeof APPEARANCES)[number];

/** Electron's `interfaceStyle`: `liquid-glass` draws the macOS Liquid Glass surfaces, `default`
 * solid ones. */
export const INTERFACE_STYLES = ['default', 'liquid-glass'] as const;
export type InterfaceStyle = (typeof INTERFACE_STYLES)[number];

/** The interface languages this app has words for; `system` follows the system's locale. */
export const INTERFACE_LANGUAGES = ['system', 'zh', 'en'] as const;
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

/** What the OpenAI-compatible service needs: the backend's `key`, `model`
 * and `base_url` fields. Empty fields take the backend's defaults. */
export interface OpenAISettings {
  key: string;
  model: string;
  baseUrl: string;
}

export interface Preferences {
  engine: Engine;
  sourceLanguage: string;
  targetLanguage: string;
  service: Service;
  openai: OpenAISettings;
  translationMode: TranslationMode;
  pageConcurrency: number;
  concurrency: number;
  reuseTranslations: boolean;
  interactionMode: InteractionMode;
  documentOpenMode: DocumentOpenMode;
  appearance: Appearance;
  interfaceLanguage: InterfaceLanguage;
  interfaceStyle: InterfaceStyle;
  reduceTransparency: boolean;
}

/** Electron's defaults (`preference-state.mjs`), but for `interfaceStyle`: Electron starts on
 * `default`, this app on the Liquid Glass it is drawn for. */
export const DEFAULT_PREFERENCES: Preferences = {
  engine: 'pdf_inspector',
  sourceLanguage: 'English',
  targetLanguage: 'Simplified Chinese',
  service: 'auto',
  openai: { key: '', model: '', baseUrl: '' },
  translationMode: 'reading-ahead',
  pageConcurrency: 2,
  concurrency: 2,
  reuseTranslations: false,
  interactionMode: 'reading',
  documentOpenMode: 'translation',
  appearance: 'system',
  interfaceLanguage: 'system',
  interfaceStyle: 'liquid-glass',
  reduceTransparency: false,
};

export const MIN_PARALLEL = 1;
export const MAX_PARALLEL = 12;

/** All preferences under this storage key, as JSON. */
export const PREFERENCES_KEY = 'preferences';
/** Where earlier builds kept the target language alone. */
const LEGACY_LANGUAGE_KEY = 'targetLanguage';

export const preferences = signal<Preferences>(DEFAULT_PREFERENCES);
/** Whether surfaces draw Liquid Glass: Settings › Appearance › Liquid Glass is on and Reduce
 * transparency off. Otherwise every glass surface takes a solid fill, as Electron's
 * `[data-reduce-transparency='true']` styles do. NSH reads no system reduce-transparency
 * setting, so this is the app's own. */
export const liquidGlass = computed(
  () => preferences().interfaceStyle === 'liquid-glass' && !preferences().reduceTransparency,
);
/** Why the Keychain did not take the API key last time, shown under the key's field. */
export const keychainError = signal<string | null>(null);

function oneOf<T extends string>(values: readonly T[], value: unknown, fallback: T): T {
  return values.includes(value as T) ? (value as T) : fallback;
}

function language(value: unknown, fallback: string): string {
  return LANGUAGES.some((entry) => entry.name === value) ? (value as string) : fallback;
}

function parallel(value: unknown, fallback: number): number {
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_PARALLEL &&
    value <= MAX_PARALLEL
    ? value
    : fallback;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

/** Saved preferences, each value checked and replaced by its default when
 * it is not one the app supports. */
export function parsePreferences(saved: unknown): Preferences {
  const value = record(saved);
  const openai = record(value.openai);
  const defaults = DEFAULT_PREFERENCES;
  return {
    engine: oneOf(SUPPORTED_ENGINES, value.engine, defaults.engine),
    sourceLanguage: language(value.sourceLanguage, defaults.sourceLanguage),
    targetLanguage: language(value.targetLanguage, defaults.targetLanguage),
    service: oneOf(SUPPORTED_SERVICES, value.service, defaults.service),
    openai: { key: text(openai.key), model: text(openai.model), baseUrl: text(openai.baseUrl) },
    translationMode: oneOf(
      SUPPORTED_TRANSLATION_MODES,
      value.translationMode,
      defaults.translationMode,
    ),
    pageConcurrency: parallel(value.pageConcurrency, defaults.pageConcurrency),
    concurrency: parallel(value.concurrency, defaults.concurrency),
    reuseTranslations:
      typeof value.reuseTranslations === 'boolean'
        ? value.reuseTranslations
        : defaults.reuseTranslations,
    interactionMode: oneOf(
      SUPPORTED_INTERACTION_MODES,
      value.interactionMode,
      defaults.interactionMode,
    ),
    documentOpenMode: oneOf(DOCUMENT_OPEN_MODES, value.documentOpenMode, defaults.documentOpenMode),
    appearance: oneOf(APPEARANCES, value.appearance, defaults.appearance),
    interfaceLanguage: oneOf(
      INTERFACE_LANGUAGES,
      value.interfaceLanguage,
      defaults.interfaceLanguage,
    ),
    interfaceStyle: oneOf(INTERFACE_STYLES, value.interfaceStyle, defaults.interfaceStyle),
    reduceTransparency:
      typeof value.reduceTransparency === 'boolean'
        ? value.reduceTransparency
        : defaults.reduceTransparency,
  };
}

/** The Keychain account that holds the OpenAI-compatible service's API key. */
export const OPENAI_KEY_ACCOUNT = 'openai-api-key';

/** The preferences as saved in Storage: everything but the API key, which the Keychain keeps. */
function stored(prefs: Preferences): string {
  return JSON.stringify({ ...prefs, openai: { ...prefs.openai, key: '' } });
}

/** Moves an API key that earlier builds saved in Storage into the Keychain, then rewrites the
 * stored preferences without it. When the Keychain refuses, the key stays where it was. */
async function migrateKey(loaded: Preferences, storedKey: string): Promise<string> {
  try {
    const kept = await Keychain.get(OPENAI_KEY_ACCOUNT);
    if (!storedKey) return kept ?? '';
    if (!kept) await Keychain.set(OPENAI_KEY_ACCOUNT, storedKey);
    await Storage.setItem(PREFERENCES_KEY, stored(loaded));
    return kept || storedKey;
  } catch {
    return storedKey;
  }
}

/** Reads the saved preferences into `preferences`, and the API key from the Keychain. */
export async function loadSavedPreferences(): Promise<void> {
  const saved = await Storage.getItem(PREFERENCES_KEY);
  let parsed: unknown = {};
  if (saved) {
    try {
      parsed = JSON.parse(saved);
    } catch {
      parsed = {};
    }
  } else {
    const legacy = await Storage.getItem(LEGACY_LANGUAGE_KEY);
    if (legacy) parsed = { targetLanguage: legacy };
  }
  const loaded = parsePreferences(parsed);
  const key = await migrateKey(loaded, loaded.openai.key);
  preferences.set({ ...loaded, openai: { ...loaded.openai, key } });
  setColorScheme(loaded.appearance);
}

/** Changes one preference and saves them all. */
export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  const next = { ...preferences(), [key]: value };
  preferences.set(next);
  if (key === 'appearance') setColorScheme(next.appearance);
  void Storage.setItem(PREFERENCES_KEY, stored(next));
}

/** Changes one of the OpenAI-compatible service's fields; the API key goes to the Keychain. */
export function setOpenAI(field: keyof OpenAISettings, value: string): void {
  setPreference('openai', { ...preferences().openai, [field]: value });
  if (field !== 'key') return;
  Keychain.set(OPENAI_KEY_ACCOUNT, value.trim()).then(
    () => keychainError.set(null),
    (error: unknown) => keychainError.set(error instanceof Error ? error.message : String(error)),
  );
}

/** The service selection `/api/translate` takes as `translationService`. */
export interface ServiceSelection {
  id: Service;
  values?: Record<string, string>;
}

/** What a translation request carries besides the text, and the key that
 * tells translations made with different ones apart. */
export interface TranslationProfile {
  key: string;
  language: string;
  sourceLanguage: string;
  translationService: ServiceSelection;
  reuseTranslations: boolean;
  concurrency: number;
}

function serviceSelection(prefs: Preferences): ServiceSelection {
  if (prefs.service !== 'openai') return { id: prefs.service };
  const values: Record<string, string> = {};
  const { key, model, baseUrl } = prefs.openai;
  if (key.trim()) values.key = key.trim();
  if (model.trim()) values.model = model.trim();
  if (baseUrl.trim()) values.base_url = baseUrl.trim();
  return { id: 'openai', values };
}

/** The current translation profile. Its `key` changes with the languages,
 * the service and the OpenAI model and base URL; not with the API key or the
 * parallelism, which do not change what a translation says. */
export const translationProfile = computed<TranslationProfile>(() => {
  const prefs = preferences();
  const service =
    prefs.service === 'openai'
      ? `openai(${prefs.openai.model.trim()}@${prefs.openai.baseUrl.trim()})`
      : prefs.service;
  return {
    key: `${prefs.sourceLanguage}>${prefs.targetLanguage}|${service}`,
    language: prefs.targetLanguage,
    sourceLanguage: prefs.sourceLanguage,
    translationService: serviceSelection(prefs),
    reuseTranslations: prefs.reuseTranslations,
    concurrency: prefs.concurrency,
  };
});

/** How many pages ahead of and behind the current one are translated:
 * Electron's "reading" mode prepares the next screen, "reading-ahead" six
 * pages ahead and two behind. */
export const translationScope = computed(() =>
  preferences().translationMode === 'reading' ? { ahead: 1, behind: 0 } : { ahead: 6, behind: 2 },
);

export const targetLanguage = computed(() => preferences().targetLanguage);
