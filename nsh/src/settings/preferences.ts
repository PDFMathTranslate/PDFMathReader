import { computed, setColorScheme, signal, Storage } from 'nsh';
import { Keychain } from 'pdf-native';
import { DEFAULT_GENERAL, type GeneralPreferences, parseGeneral } from './general';
import {
  DEFAULT_READING_AIDS,
  parseReadingAids,
  type ReadingAidPreferences,
} from '../aids/options';
import { DEFAULT_DISPLAY, type DisplayPreferences, parseDisplay } from '../aids/display-options';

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
/** `full` translates every page of the document in the background, `reading-ahead` the pages
 * around the one in view (laid out or not), `reading` the pages on screen and the next. */
export const SUPPORTED_TRANSLATION_MODES: readonly TranslationMode[] = TRANSLATION_MODES;

export const INTERACTION_MODES = ['reading', 'comparison'] as const;
export type InteractionMode = (typeof INTERACTION_MODES)[number];
/** `reading` draws translations as selectable text; `comparison` makes each paragraph a button
 * that switches it between translation and original, as Electron's comparison mode does. */
export const SUPPORTED_INTERACTION_MODES: readonly InteractionMode[] = INTERACTION_MODES;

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

/** A named glossary, as Electron's Glossary settings keep them: enabled ones are sent with
 * every translation request (`shared/translation/glossary.mjs`). */
export interface Glossary {
  id: string;
  name: string;
  enabled: boolean;
  entries: { source: string; target: string }[];
}

/** A user-defined OpenAI-compatible service (Electron's `customTranslationServices`): sent to
 * every kernel as its own OpenAI-compatible backend. Its API key is in the Keychain under
 * `customServiceAccount(id)`. */
export interface CustomService {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
}

/** Electron's `MAX_CUSTOM_SERVICE_NAME`. */
export const MAX_CUSTOM_SERVICE_NAME = 80;
export const MAX_CUSTOM_SERVICES = 32;
const CUSTOM_ID = /^custom-[a-z0-9]{8,32}$/;

export function customServiceAccount(id: string): string {
  return `custom-service:${id}`;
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
  glossaries: Glossary[];
  /** Stop translating after the reference list's heading (`/api/references-start`). */
  skipReferences: boolean;
  /** Ask the Typesafe classifier whether a document is already in the target language before
   * translating it automatically (`/api/document-language`). */
  documentLanguageDetection: boolean;
  /** The Typesafe (Jev) API token the classifiers use; empty uses the backend's own. */
  jevApiToken: string;
  /** Join a paragraph split across pages or columns before translating it, when the Typesafe
   * classifier says the two halves are one paragraph (`/api/paragraph-continuation`). */
  paragraphContinuationDetection: boolean;
  /** Lay the paper colour under kernel translations so only they show (scanned documents). */
  coverOriginalText: boolean;
  /** Electron's Translation Compare: the side-by-side kernel comparison is offered. */
  translationCompareEnabled: boolean;
  /** Electron's Optimize paragraph gaps: pages close up the blank space between paragraphs. */
  optimizeParagraphGaps: boolean;
  /** Electron's Check topic sentences with Jev: the classifier confirms each emphasized topic
   * sentence (`src/aids/topicClassifier.ts`). */
  topicSentenceDetection: boolean;
  /** Each Python kernel's advanced options that differ from its defaults (Settings › Kernel
   * options, and the prompt and Prefer GPU), sent with its pages as `advancedOptions`. */
  kernelAdvancedOptions: KernelAdvancedOptions;
  /** Electron's Show kernel in the toolbar: a kernel pop-up beside the translation button. */
  showKernelToolbarShortcut: boolean;
  /** The documents whose kernel failures no longer prompt (Don't prompt again for this
   * document). */
  translationErrorDismissals: string[];
  /** Electron's Automatically align document widths: a newly opened document whose pages differ
   * in width is scaled to the most common width and saved. */
  autoAlignDocumentWidth: boolean;
  customServices: CustomService[];
  /** The custom service in use, with `service` `openai`; empty when none is. */
  customService: string;
  /** Reading aids and document tools (`src/aids`): emphasis, bionic reading, contents,
   * watermarks, formula OCR and the Ultra fast font. */
  readingAids: ReadingAidPreferences;
  /** Reading behavior, document processing, performance, recents and shortcuts (`./general`). */
  general: GeneralPreferences;
  /** Electron's Restore documents on startup: reopen the documents open at quit, each where it
   * was being read (`src/navigation/restore.ts`). */
  restoreDocuments: boolean;
  /** Electron's Force smooth scrolling: a mouse wheel's notches glide instead of jumping. */
  forceSmoothScrolling: boolean;
  /** Electron's Only for mouse, under it. NSH smooths mouse wheels only and leaves trackpads to
   * the system, so the reader behaves the same either way; the choice is kept for Electron's
   * settings. */
  smoothScrollingMouseOnly: boolean;
  /** Electron's Auto-hide header: the toolbar slides away while the pages scroll down. */
  autoHideHeader: boolean;
  /** Electron's Reduce resource usage: while the window is not the active one (unfocused,
   * hidden or minimized), the reader stops rendering pages and releases their images after a
   * second; full-document translation goes on. */
  reduceResourceUsage: boolean;
  /** Electron's Reduce rendering frame rate in background (`backgroundThrottling`): while the
   * window is hidden or minimized, the reader's own frame loops and timers wait. */
  reduceBackgroundFrameRate: boolean;
  /** Electron's Automatically check and install updates: the release feed is checked 30 s after
   * launch and every 6 hours. */
  autoCheckUpdates: boolean;
  /** Electron's Default page crop: documents open with `defaultPageCropX` of their width and
   * `defaultPageCropY` of their height trimmed (each split between its two edges), and Trim
   * Margins trims that much. */
  defaultPageCropEnabled: boolean;
  defaultPageCropX: number;
  defaultPageCropY: number;
  /** Electron's Use a remote Precise kernel: pages the Precise kernel translates go to a
   * zotero-pdf2zh compatible server at `url` while its health check passes. */
  remoteKernel: RemoteKernelPreferences;
  /** Electron's Auto-discovery: while kernels are shared with iPhone and iPad, this computer is
   * advertised on the local network (`src/companion`). */
  companionDiscoveryEnabled: boolean;
  /** Electron's Support EPUB files: EPUB books open as paged documents (`src/epub`). */
  epubEnabled: boolean;
  /** Accent colour, Dock icon, reduced padding, paragraph boundaries and window mode
   * (`src/aids/display.ts`). */
  display: DisplayPreferences;
}

/** The remote Precise kernel: on or off, the server's URL and, optionally, the translation
 * service the server is to use. */
export interface RemoteKernelPreferences {
  enabled: boolean;
  url: string;
  service: string;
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
  glossaries: [],
  skipReferences: false,
  documentLanguageDetection: false,
  jevApiToken: '',
  paragraphContinuationDetection: false,
  coverOriginalText: false,
  translationCompareEnabled: false,
  optimizeParagraphGaps: false,
  topicSentenceDetection: false,
  kernelAdvancedOptions: {},
  showKernelToolbarShortcut: false,
  translationErrorDismissals: [],
  autoAlignDocumentWidth: false,
  customServices: [],
  customService: '',
  readingAids: DEFAULT_READING_AIDS,
  general: DEFAULT_GENERAL,
  restoreDocuments: true,
  forceSmoothScrolling: false,
  smoothScrollingMouseOnly: false,
  autoHideHeader: true,
  reduceResourceUsage: true,
  reduceBackgroundFrameRate: true,
  autoCheckUpdates: true,
  defaultPageCropEnabled: false,
  defaultPageCropX: 0,
  defaultPageCropY: 0,
  remoteKernel: { enabled: false, url: '', service: '' },
  companionDiscoveryEnabled: false,
  epubEnabled: false,
  display: DEFAULT_DISPLAY,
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

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** A default crop share of an axis: 0–0.5 in steps of 1%, as Electron's percentage fields. */
function cropShare(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 0.5
    ? Math.round(value * 100) / 100
    : fallback;
}

/** The remote kernel's settings with Electron's limits: a URL of up to 2048 characters and a
 * service name of up to 100. */
function remoteKernelPreferences(value: unknown): RemoteKernelPreferences {
  const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (entry: unknown, limit: number) =>
    typeof entry === 'string' && entry.length <= limit ? entry : '';
  return {
    enabled: flag(saved.enabled, false),
    url: text(saved.url, 2048),
    service: text(saved.service, 100),
  };
}

/** Saved glossaries with Electron's limits (`validGlossaries`): at most 50 of 1000 entries. */
function glossaries(value: unknown): Glossary[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).flatMap((item) => {
    const library = record(item);
    if (typeof library.id !== 'string' || typeof library.name !== 'string') return [];
    const entries = Array.isArray(library.entries) ? library.entries : [];
    return [
      {
        id: library.id,
        name: library.name.slice(0, 200),
        enabled: library.enabled !== false,
        entries: entries.slice(0, 1000).flatMap((entry) => {
          const { source, target } = record(entry);
          return typeof source === 'string' && typeof target === 'string'
            ? [{ source: source.slice(0, 500), target: target.slice(0, 500) }]
            : [];
        }),
      },
    ];
  });
}

function customServices(value: unknown): CustomService[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  return value.slice(0, MAX_CUSTOM_SERVICES).flatMap((item) => {
    const entry = record(item);
    if (typeof entry.id !== 'string' || !CUSTOM_ID.test(entry.id) || ids.has(entry.id)) return [];
    ids.add(entry.id);
    return [
      {
        id: entry.id,
        name: text(entry.name).slice(0, MAX_CUSTOM_SERVICE_NAME),
        baseUrl: text(entry.baseUrl).slice(0, 2048),
        model: text(entry.model).slice(0, 2048),
      },
    ];
  });
}

/** A kernel option's value as Electron keeps it: a finite number, a flag or a short string. */
export type KernelOptionValue = string | number | boolean;
/** Electron's `kernelAdvancedOptions`: per Python kernel, the options set away from defaults. */
export type KernelAdvancedOptions = Partial<
  Record<'pdf_math_fast' | 'pdf_math_precise', Record<string, KernelOptionValue>>
>;

const KERNEL_OPTION_NAME = /^[a-z][a-z0-9_]*$/;

/** Electron's `cloneKernelAdvancedOptions` with `isValidKernelOptionValue`: unknown kernels,
 * bad names and values are dropped. */
function kernelAdvancedOptions(value: unknown): KernelAdvancedOptions {
  const result: KernelAdvancedOptions = {};
  const source = record(value);
  for (const engine of ['pdf_math_fast', 'pdf_math_precise'] as const) {
    const options = source[engine];
    if (!options || typeof options !== 'object' || Array.isArray(options)) continue;
    const kept: Record<string, KernelOptionValue> = {};
    for (const [key, option] of Object.entries(options as Record<string, unknown>))
      if (
        KERNEL_OPTION_NAME.test(key) &&
        (Number.isFinite(option) ||
          typeof option === 'boolean' ||
          (typeof option === 'string' && option.length <= 4000))
      )
        kept[key] = option as KernelOptionValue;
    result[engine] = kept;
  }
  return result;
}

/** Sets (or, with `undefined`, removes) one advanced option of a Python kernel. */
export function setKernelOption(
  engine: 'pdf_math_fast' | 'pdf_math_precise',
  id: string,
  value: KernelOptionValue | undefined,
): void {
  const current = { ...preferences().kernelAdvancedOptions[engine] };
  if (value === undefined) delete current[id];
  else current[id] = value;
  setPreference('kernelAdvancedOptions', {
    ...preferences().kernelAdvancedOptions,
    [engine]: current,
  });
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
    glossaries: glossaries(value.glossaries),
    skipReferences: flag(value.skipReferences, defaults.skipReferences),
    documentLanguageDetection: flag(
      value.documentLanguageDetection,
      defaults.documentLanguageDetection,
    ),
    jevApiToken: text(value.jevApiToken),
    paragraphContinuationDetection: flag(
      value.paragraphContinuationDetection,
      defaults.paragraphContinuationDetection,
    ),
    coverOriginalText: flag(value.coverOriginalText, defaults.coverOriginalText),
    translationCompareEnabled: flag(
      value.translationCompareEnabled,
      defaults.translationCompareEnabled,
    ),
    optimizeParagraphGaps: flag(value.optimizeParagraphGaps, defaults.optimizeParagraphGaps),
    topicSentenceDetection: flag(value.topicSentenceDetection, defaults.topicSentenceDetection),
    kernelAdvancedOptions: kernelAdvancedOptions(value.kernelAdvancedOptions),
    showKernelToolbarShortcut: flag(
      value.showKernelToolbarShortcut,
      defaults.showKernelToolbarShortcut,
    ),
    translationErrorDismissals: Array.isArray(value.translationErrorDismissals)
      ? value.translationErrorDismissals
          .filter((id): id is string => typeof id === 'string' && id.length <= 1024)
          .slice(-1000)
      : [],
    autoAlignDocumentWidth: flag(value.autoAlignDocumentWidth, defaults.autoAlignDocumentWidth),
    customServices: customServices(value.customServices),
    customService:
      typeof value.customService === 'string' &&
      customServices(value.customServices).some((entry) => entry.id === value.customService)
        ? value.customService
        : '',
    readingAids: parseReadingAids(value.readingAids),
    general: parseGeneral(value.general),
    restoreDocuments: flag(value.restoreDocuments, defaults.restoreDocuments),
    forceSmoothScrolling: flag(value.forceSmoothScrolling, defaults.forceSmoothScrolling),
    smoothScrollingMouseOnly: flag(
      value.smoothScrollingMouseOnly,
      defaults.smoothScrollingMouseOnly,
    ),
    autoHideHeader: flag(value.autoHideHeader, defaults.autoHideHeader),
    reduceResourceUsage: flag(value.reduceResourceUsage, defaults.reduceResourceUsage),
    reduceBackgroundFrameRate: flag(
      value.reduceBackgroundFrameRate,
      defaults.reduceBackgroundFrameRate,
    ),
    autoCheckUpdates: flag(value.autoCheckUpdates, defaults.autoCheckUpdates),
    defaultPageCropEnabled: flag(value.defaultPageCropEnabled, defaults.defaultPageCropEnabled),
    defaultPageCropX: cropShare(value.defaultPageCropX, defaults.defaultPageCropX),
    defaultPageCropY: cropShare(value.defaultPageCropY, defaults.defaultPageCropY),
    remoteKernel: remoteKernelPreferences(value.remoteKernel),
    companionDiscoveryEnabled: flag(
      value.companionDiscoveryEnabled,
      defaults.companionDiscoveryEnabled,
    ),
    epubEnabled: flag(value.epubEnabled, defaults.epubEnabled),
    display: parseDisplay(value.display),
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
  await loadCustomServiceKeys(loaded.customServices);
}

/** Reads the custom services' API keys from the Keychain into `customServiceKeys`. */
export async function loadCustomServiceKeys(services: CustomService[]): Promise<void> {
  const keys: Record<string, string> = {};
  for (const service of services)
    keys[service.id] =
      (await Keychain.get(customServiceAccount(service.id)).catch(() => null)) ?? '';
  customServiceKeys.set(keys);
}

/** Saves a custom service's API key in the Keychain (empty deletes it). */
export function setCustomServiceKey(id: string, key: string): void {
  customServiceKeys.update((keys) => ({ ...keys, [id]: key.trim() }));
  Keychain.set(customServiceAccount(id), key.trim()).then(
    () => keychainError.set(null),
    (error: unknown) => keychainError.set(error instanceof Error ? error.message : String(error)),
  );
}

/** Changes one preference and saves them all. */
export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  const next = { ...preferences(), [key]: value };
  if (key === 'service') next.customService = '';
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
  /** A built-in service, or a custom service's own id (`custom-…`), which the backend runs on
   * the kernel's OpenAI-compatible translator, as Electron's `resolveCustomSelection`. */
  id: Service | `custom-${string}`;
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
  /** The enabled glossaries' terms, longest first, each source once. */
  glossary: { source: string; target: string }[];
}

/** Electron's `glossaryEntries`: the enabled glossaries' terms, the first of each source kept,
 * longest source first so longer terms win. */
export function glossaryEntries(libraries: Glossary[]): { source: string; target: string }[] {
  const entries = new Map<string, string>();
  for (const library of libraries) {
    if (!library.enabled) continue;
    for (const { source, target } of library.entries)
      if (source.trim() && target.trim() && !entries.has(source.trim()))
        entries.set(source.trim(), target.trim());
  }
  return [...entries]
    .map(([source, target]) => ({ source, target }))
    .sort((a, b) => b.source.length - a.source.length);
}

/** The custom services' API keys, read from the Keychain at launch and when they change. */
export const customServiceKeys = signal<Record<string, string>>({});

/** The custom service in use, if `service` is `openai` and one is chosen. */
function activeCustomService(prefs: Preferences): CustomService | undefined {
  return prefs.service === 'openai' && prefs.customService
    ? prefs.customServices.find((entry) => entry.id === prefs.customService)
    : undefined;
}

function serviceSelection(prefs: Preferences): ServiceSelection {
  if (prefs.service !== 'openai') return { id: prefs.service };
  const custom = activeCustomService(prefs);
  if (custom) {
    const values: Record<string, string> = {};
    const key = customServiceKeys()[custom.id]?.trim();
    if (key) values.key = key;
    if (custom.model.trim()) values.model = custom.model.trim();
    if (custom.baseUrl.trim()) values.base_url = custom.baseUrl.trim();
    return { id: custom.id as `custom-${string}`, values };
  }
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
  const custom = activeCustomService(prefs);
  const service = custom
    ? `${custom.id}(${custom.model.trim()}@${custom.baseUrl.trim()})`
    : prefs.service === 'openai'
      ? `openai(${prefs.openai.model.trim()}@${prefs.openai.baseUrl.trim()})`
      : prefs.service;
  const glossary = glossaryEntries(prefs.glossaries);
  const terms = glossary.length ? `|g:${JSON.stringify(glossary)}` : '';
  return {
    key: `${prefs.sourceLanguage}>${prefs.targetLanguage}|${service}${terms}`,
    language: prefs.targetLanguage,
    sourceLanguage: prefs.sourceLanguage,
    translationService: serviceSelection(prefs),
    reuseTranslations: prefs.reuseTranslations,
    concurrency: prefs.concurrency,
    glossary,
  };
});

/** How many pages ahead of and behind the current one are translated:
 * Electron's "reading" mode prepares the next screen, "reading-ahead" six
 * pages ahead and two behind. */
export const translationScope = computed(() => {
  const mode = preferences().translationMode;
  if (mode === 'full') return { ahead: Infinity, behind: Infinity };
  return mode === 'reading' ? { ahead: 1, behind: 0 } : { ahead: 6, behind: 2 };
});

export const targetLanguage = computed(() => preferences().targetLanguage);

/** Whether a custom service can translate: Electron's `customServiceReady` needs its base URL,
 * model and API key. */
export function customServiceComplete(service: CustomService, key: string): boolean {
  return Boolean(service.baseUrl.trim() && service.model.trim() && key.trim());
}

/** Translates with custom service `id` (an OpenAI-compatible service of the user's), or with
 * the built-in OpenAI-compatible service (`''`). */
export function useCustomService(id: string): void {
  const next = { ...preferences(), service: 'openai' as const, customService: id };
  preferences.set(next);
  void Storage.setItem(PREFERENCES_KEY, stored(next));
}
