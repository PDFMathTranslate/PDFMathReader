import { computed, setColorScheme, signal, Storage, untracked } from 'nsh';
import { Credentials, Keychain, UserData } from 'pdf-native';
import {
  applyChanges,
  createPreferenceFile,
  moveInto,
  OPENAI_FIELDS,
  overlay,
} from '../storage/preferences-file';
import { DEFAULT_GENERAL, type GeneralPreferences, parseGeneral } from './general';
import {
  DEFAULT_READING_AIDS,
  parseReadingAids,
  type ReadingAidPreferences,
} from '../aids/options';
import { DEFAULT_DISPLAY, type DisplayPreferences, parseDisplay } from '../aids/display-options';
import { SUPPORTED_UI_LANGUAGES } from '../i18n/generated/options';
import { setOpaqueSource } from '../shell/theme';
import { electronBindings } from './shortcut-catalog';

/** Translation languages by the names the backend's routes take
 * (`languageName` in `language-names.ts` shows them). The order is the Electron app's (`shared/translation/languages.mjs`). */
export const LANGUAGES = [
  { name: 'Simplified Chinese' },
  { name: 'Traditional Chinese' },
  { name: 'English' },
  { name: 'Japanese' },
  { name: 'Korean' },
  { name: 'French' },
  { name: 'German' },
  { name: 'Spanish' },
  { name: 'Russian' },
  { name: 'Italian' },
  { name: 'Portuguese' },
  { name: 'Brazilian Portuguese' },
  { name: 'Traditional Chinese (Hong Kong)' },
  { name: 'Polish' },
  { name: 'Dutch' },
  { name: 'Ukrainian' },
  { name: 'Czech' },
  { name: 'Romanian' },
  { name: 'Hungarian' },
  { name: 'Slovak' },
  { name: 'Croatian' },
  { name: 'Slovenian' },
  { name: 'Bulgarian' },
  { name: 'Serbian' },
  { name: 'Greek' },
  { name: 'Swedish' },
  { name: 'Danish' },
  { name: 'Norwegian' },
  { name: 'Finnish' },
  { name: 'Icelandic' },
  { name: 'Estonian' },
  { name: 'Latvian' },
  { name: 'Lithuanian' },
  { name: 'Turkish' },
  { name: 'Vietnamese' },
  { name: 'Indonesian' },
  { name: 'Malay' },
  { name: 'Filipino' },
  { name: 'Thai' },
  { name: 'Catalan' },
  { name: 'Irish' },
  { name: 'Albanian' },
  { name: 'Afrikaans' },
  { name: 'Swahili' },
  { name: 'Armenian' },
  { name: 'Georgian' },
  { name: 'Mongolian' },
  { name: 'Arabic' },
  { name: 'Hebrew' },
  { name: 'Hindi' },
  { name: 'Persian' },
] as const;

/** Translation kernels, as Electron's kernel mode switcher lists them. Fast and Precise are the
 * Python kernels: a stored choice of one is kept while it is not installed, and translation
 * reports the kernel as unavailable until it is (`kernelUnavailable` in `translation/engines.ts`),
 * as Electron does. */
export const ENGINES = ['pdf_inspector', 'pdf_math_fast', 'pdf_math_precise'] as const;
export type Engine = (typeof ENGINES)[number];
export const SUPPORTED_ENGINES: readonly Engine[] = ENGINES;

/** The services `/api/translate` takes for `pdf_inspector`
 * (`server/translation/provider-runtime.mjs`). ChatGPT Subscription can be
 * chosen once its account is signed in and has a model (`serviceSelectable` in `chatgpt.ts`). */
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
  'chatgpt-subscription',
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

/** Electron's interface language choices: `system` follows the system's locale, then its 16
 * languages in the order of their English names (`shared/i18n/ui-language.mjs`). */
export const INTERFACE_LANGUAGES = ['system', ...SUPPORTED_UI_LANGUAGES] as const;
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
  /** Electron's shortcut override map; null clears a command and missing restores its default. */
  shortcutBindings: Record<string, string | null>;
  engine: Engine;
  sourceLanguage: string;
  targetLanguage: string;
  /** The current kernel's service; with `customService`, what `kernelServices` holds for it. */
  service: Service;
  /** Each kernel's selected service, as Electron's `translationServices[kernel].id`: a built-in
   * service's id or a custom service's. */
  kernelServices: Record<Engine, string>;
  /** The current kernel's OpenAI-compatible settings, as `kernelOpenAI` holds them. */
  openai: OpenAISettings;
  /** Each kernel's OpenAI-compatible settings, as Electron's `profiles.openai` and service
   * credentials keep them per kernel. */
  kernelOpenAI: Record<Engine, OpenAISettings>;
  /** The model ChatGPT Subscription translates with (`slug`), `''` before one is chosen. */
  chatGPTModel: string;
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
  /** Electron's Performance › Effects › Reduce motion: transitions settle at once, as when the
   * system asks for less motion. */
  reduceMotion: boolean;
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
  /** Electron's `automatic`: off after Stop All Tasks in Progress, and kept off across launches
   * until translation is asked for again (`translation/scheduler.ts`). */
  automatic: boolean;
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

/** Electron's defaults (`preference-state.mjs`, `services/preferences.mjs`), but for
 * `interfaceStyle`: Electron starts on `default`, this app on the Liquid Glass it is drawn for.
 * The interface language starts on English, as Electron's `uiLanguage`. */
export const DEFAULT_PREFERENCES: Preferences = {
  shortcutBindings: {},
  engine: 'pdf_inspector',
  sourceLanguage: 'English',
  targetLanguage: 'Simplified Chinese',
  service: 'auto',
  kernelServices: { pdf_inspector: 'auto', pdf_math_fast: 'auto', pdf_math_precise: 'auto' },
  chatGPTModel: '',
  openai: { key: '', model: '', baseUrl: '' },
  kernelOpenAI: {
    pdf_inspector: { key: '', model: '', baseUrl: '' },
    pdf_math_fast: { key: '', model: '', baseUrl: '' },
    pdf_math_precise: { key: '', model: '', baseUrl: '' },
  },
  translationMode: 'reading-ahead',
  pageConcurrency: 2,
  concurrency: 2,
  reuseTranslations: false,
  interactionMode: 'reading',
  documentOpenMode: 'translation',
  appearance: 'system',
  interfaceLanguage: 'en',
  interfaceStyle: 'liquid-glass',
  reduceTransparency: false,
  reduceMotion: false,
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
  epubEnabled: true,
  automatic: true,
  display: DEFAULT_DISPLAY,
};

export const MIN_PARALLEL = 1;
export const MAX_PARALLEL = 12;

/** All preferences under this storage key, as JSON. */
export const PREFERENCES_KEY = 'preferences';
const PREFERENCES_FILE = 'reader-preferences.json';
/** Electron's own settings file, which both apps read and write (`storage/preferences-file.ts`).
 * Storage keeps the settings only this app has, and a copy of the others. */
export const preferenceFile = createPreferenceFile({
  read: () => UserData.read(PREFERENCES_FILE),
  write: (text) => UserData.write(PREFERENCES_FILE, text),
  modified: () => UserData.modified(PREFERENCES_FILE),
});
/** Set in Storage once this app's earlier settings were added to the shared file. */
export const PREFERENCES_MOVED_KEY = 'preferences-moved-to-electron';
/** Why the shared settings file could not be read or written last time; it is left as it is. */
export const preferenceFileError = signal<string | null>(null);

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
/** Where earlier builds kept the target language alone. */
const LEGACY_LANGUAGE_KEY = 'targetLanguage';

export const preferences = signal<Preferences>(DEFAULT_PREFERENCES);
/** Whether the saved preferences and keys are still being read, which waits for the user's answer
 * when the Keychain asks: no translation is requested with the defaults meanwhile. */
export const preferencesPending = signal(false);
/** System Settings › Accessibility › Display as last read (`refreshSystemAccessibility` in
 * `aids/display.ts`): Electron's `prefers-reduced-transparency` and `prefers-contrast` media
 * queries. */
export const systemDisplay = signal({ reduceTransparency: false, increaseContrast: false });

/** Whether transparency is reduced: Settings › Performance › Reduce transparency, or the system's
 * own setting, as Electron's `data-reduce-transparency` and `prefers-reduced-transparency` rules
 * both make the window's surfaces opaque. */
export const transparencyReduced = computed(
  () => preferences().reduceTransparency || systemDisplay().reduceTransparency,
);

/** Whether surfaces draw Liquid Glass: Settings › Appearance › Liquid Glass is on, and neither
 * transparency is reduced nor the system's Increase contrast is on (Electron's `accessible` in
 * `liquid-glass.mjs`). Otherwise the floating glass surfaces take a solid fill; the window's own
 * surfaces stay translucent over its material until transparency is reduced
 * (`setOpaqueSource`). */
export const liquidGlass = computed(
  () =>
    preferences().interfaceStyle === 'liquid-glass' &&
    !transparencyReduced() &&
    !systemDisplay().increaseContrast,
);
setOpaqueSource(() => transparencyReduced());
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
  const defaults = DEFAULT_PREFERENCES;
  const engine = oneOf(SUPPORTED_ENGINES, value.engine, defaults.engine);
  const custom = customServices(value.customServices);
  const kernelServices = parseKernelServices(value, custom);
  const kernelOpenAI = parseKernelOpenAI(value);
  const shortcutBindings = electronBindings(
    value.shortcutBindings ?? record(value.general).shortcutBindings,
  );
  return {
    shortcutBindings,
    engine,
    sourceLanguage: language(value.sourceLanguage, defaults.sourceLanguage),
    targetLanguage: language(value.targetLanguage, defaults.targetLanguage),
    ...serviceFields(kernelServices[engine], custom),
    kernelServices,
    chatGPTModel: text(value.chatGPTModel).trim(),
    openai: kernelOpenAI[engine],
    kernelOpenAI,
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
      value.interfaceLanguage === 'zh' ? 'zh-CN' : value.interfaceLanguage,
      defaults.interfaceLanguage,
    ),
    interfaceStyle: oneOf(INTERFACE_STYLES, value.interfaceStyle, defaults.interfaceStyle),
    reduceTransparency:
      typeof value.reduceTransparency === 'boolean'
        ? value.reduceTransparency
        : defaults.reduceTransparency,
    reduceMotion: flag(value.reduceMotion, defaults.reduceMotion),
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
    customServices: custom,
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
    automatic: flag(value.automatic, defaults.automatic),
    display: parseDisplay(value.display),
  };
}

/** The Keychain account of a kernel's OpenAI-compatible API key. Ultra fast keeps the account
 * every kernel shared before each had its own. */
export function openAIKeyAccount(engine: Engine): string {
  return engine === 'pdf_inspector' ? 'openai-api-key' : `openai-api-key:${engine}`;
}

/** The settings of each kernel, `of` each. */
function perKernel<T>(of: (engine: Engine) => T): Record<Engine, T> {
  return {
    pdf_inspector: of('pdf_inspector'),
    pdf_math_fast: of('pdf_math_fast'),
    pdf_math_precise: of('pdf_math_precise'),
  };
}

/** The saved OpenAI-compatible settings per kernel. Preferences saved before each kernel had its
 * own give every kernel the shared ones. */
function parseKernelOpenAI(value: Record<string, unknown>): Record<Engine, OpenAISettings> {
  const saved = record(value.kernelOpenAI);
  return perKernel((engine) => {
    const entry = record(value.kernelOpenAI ? saved[engine] : value.openai);
    return { key: text(entry.key), model: text(entry.model), baseUrl: text(entry.baseUrl) };
  });
}

/** Whether each kernel's API key is in its own Keychain account. While the Keychain refuses the
 * move it stays false in the saved preferences, and the next launch tries again. */
let keysPerKernel = true;

/** The preferences as saved in Storage: everything but the API keys, which the Keychain keeps. */
function stored(prefs: Preferences): string {
  return JSON.stringify({
    ...prefs,
    openai: { ...prefs.openai, key: '' },
    kernelOpenAI: perKernel((engine) => ({ ...prefs.kernelOpenAI[engine], key: '' })),
    openAIKeysPerKernel: keysPerKernel,
  });
}

/** `loaded` with each kernel's API key from the Keychain. With `migrate`, a kernel without one
 * takes the key the kernels shared, or one an earlier build left in Storage; `copy` names those
 * kernels, for `copySharedKey`. */
async function withOpenAIKeys(
  loaded: Preferences,
  migrate: boolean,
): Promise<{ prefs: Preferences; copy: Engine[] }> {
  const left = loaded.openai.key.trim();
  const found = await Promise.all(ENGINES.map((engine) => savedOpenAIKey(engine)));
  const kept = perKernel((engine) => found[ENGINES.indexOf(engine)] ?? '');
  const shared = migrate ? kept.pdf_inspector || left : '';
  const kernelOpenAI = perKernel((engine) => ({
    ...loaded.kernelOpenAI[engine],
    key: kept[engine] || shared,
  }));
  return {
    prefs: { ...loaded, kernelOpenAI, openai: kernelOpenAI[loaded.engine] },
    copy: shared ? ENGINES.filter((engine) => !kept[engine]) : [],
  };
}

/** Gives each kernel of `copy` the shared key in its own Keychain account, then rewrites the
 * stored preferences without keys. A key changed meanwhile is left as changed. When the Keychain
 * refuses, a key earlier builds left in Storage stays there. */
async function copySharedKey(shared: Record<Engine, OpenAISettings>, copy: Engine[]) {
  try {
    for (const engine of copy)
      if (preferences().kernelOpenAI[engine].key === shared[engine].key)
        await saveKey(engine, 'openai', shared[engine].key);
    keysPerKernel = true;
    if (preferences().kernelOpenAI.pdf_inspector.key || copy.length)
      await Storage.setItem(PREFERENCES_KEY, stored(preferences()));
  } catch {}
}

/** Reads the saved preferences into `preferences`, and the API keys from the Keychain. The keys
 * come first: setting `preferences` starts the translation requests that carry them. */
export async function loadSavedPreferences(): Promise<void> {
  preferencesPending.set(true);
  try {
    await loadAllPreferences();
  } finally {
    preferencesPending.set(false);
  }
}

async function loadAllPreferences(): Promise<void> {
  const saved = await Storage.getItem(PREFERENCES_KEY);
  let parsed: unknown = {};
  if (saved) {
    try {
      parsed = JSON.parse(saved);
    } catch {}
  } else {
    const legacy = await Storage.getItem(LEGACY_LANGUAGE_KEY);
    if (legacy) parsed = { targetLanguage: legacy };
  }
  if (record(parsed).openai && !record(parsed).kernelOpenAI)
    parsed = { ...record(parsed), kernelOpenAI: parseKernelOpenAI(record(parsed)) };
  await showSavedPreferences(record(parsed));
  await loadSharedKeys();
  parsed = await withSharedPreferences(record(parsed));
  const loaded = parsePreferences(parsed);
  const migrate = record(parsed).openAIKeysPerKernel !== true;
  keysPerKernel = !migrate;
  const [{ prefs, copy }] = await Promise.all([
    withOpenAIKeys(loaded, migrate),
    loadCustomServiceKeys(loaded.customServices),
  ]);
  preferences.set(prefs);
  setColorScheme(loaded.appearance);
  if (migrate) await copySharedKey(prefs.kernelOpenAI, copy);
}

/** Applies the saved settings before the keys are read: macOS may ask for the Keychain password
 * first, and the app looks as it was left meanwhile. `preferencesPending` holds the requests. */
async function showSavedPreferences(saved: Record<string, unknown>): Promise<void> {
  const raw = await preferenceFile.load().catch(() => null);
  const shown = parsePreferences(raw ? overlay(saved, raw) : saved);
  preferences.set(shown);
  setColorScheme(shown.appearance);
}

/** `saved` with the shared file's settings laid over it. The first time, what only this app has is
 * added to the file, and the keys of custom services both apps had go to Electron's ids. */
async function withSharedPreferences(
  saved: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  try {
    if (Object.keys(saved).length && !(await Storage.getItem(PREFERENCES_MOVED_KEY))) {
      const own = JSON.parse(stored(parsePreferences(saved))) as Record<string, unknown>;
      let ids: Record<string, string> = {};
      await preferenceFile.update((raw) => {
        const moved = moveInto(raw, own);
        ids = moved.ids;
        return moved.raw;
      });
      await moveKeys(own, ids);
      await Storage.setItem(PREFERENCES_MOVED_KEY, 'true');
    }
    const raw = await preferenceFile.load();
    preferenceFileError.set(null);
    return raw ? overlay(saved, raw) : saved;
  } catch (error) {
    preferenceFileError.set(message(error));
    return saved;
  }
}

const KEYS_FILE = 'translation-service-credentials.enc';
type KeyEngine = Engine | 'custom';
/** The keys in Electron's encrypted file, which this app shares once installed; `null` in a
 * checkout or a test, which keep theirs under the Keychain accounts of this app. */
let sharedKeys: Record<string, unknown> | null = null;
let sharedKeysModified: number | null = null;

async function loadSharedKeys(): Promise<void> {
  try {
    const modified = await UserData.modified(KEYS_FILE);
    const text = await Credentials.load();
    sharedKeys = text === null ? null : record(JSON.parse(text));
    sharedKeysModified = modified;
  } catch (error) {
    keychainError.set(message(error));
  }
}

function keyField(engine: KeyEngine): string {
  return engine === 'custom' ? 'key' : OPENAI_FIELDS[engine].key;
}

function sharedKey(engine: KeyEngine, service: string): string {
  return text(record(record(sharedKeys?.[engine])[service])[keyField(engine)]);
}

/** This app's own Keychain account of a key, from before it shared Electron's. */
function ownAccount(engine: KeyEngine, service: string): string {
  return engine === 'custom' ? customServiceAccount(service) : openAIKeyAccount(engine);
}

/** A kernel's OpenAI key as saved; `null` when there is none. */
async function savedOpenAIKey(engine: Engine): Promise<string | null> {
  if (sharedKeys) return sharedKey(engine, 'openai') || null;
  return Keychain.get(openAIKeyAccount(engine)).catch(() => null);
}

/** Saves a key where this run keeps them (empty removes it). */
async function saveKey(engine: KeyEngine, service: string, key: string): Promise<void> {
  if (!sharedKeys) return Keychain.set(ownAccount(engine, service), key);
  await Credentials.set(engine, service, keyField(engine), key);
  await loadSharedKeys();
}

/** Adds the keys only this app had to Electron's, those of `ids` under Electron's ids. */
async function moveKeys(own: Record<string, unknown>, ids: Record<string, string>): Promise<void> {
  const services = (Array.isArray(own.customServices) ? own.customServices : []).map((service) =>
    text(record(service).id),
  );
  const keys: [KeyEngine, string, string][] = [
    ...ENGINES.map((engine): [KeyEngine, string, string] => [engine, 'openai', 'openai']),
    ...services.map((id): [KeyEngine, string, string] => ['custom', id, ids[id] ?? id]),
  ];
  for (const [engine, from, to] of keys) {
    if (!sharedKeys && from === to) continue;
    const key = await Keychain.get(ownAccount(engine, from)).catch(() => null);
    if (!key) continue;
    const kept = sharedKeys
      ? sharedKey(engine, to)
      : await Keychain.get(ownAccount(engine, to)).catch(() => key);
    if (!kept) await saveKey(engine, to, key);
  }
}

/** Takes over the settings and keys the Electron app wrote since they were last read. */
export async function reloadSharedPreferences(): Promise<void> {
  try {
    const changedKeys =
      sharedKeys !== null && (await UserData.modified(KEYS_FILE)) !== sharedKeysModified;
    if (changedKeys) await loadSharedKeys();
    const raw = (await preferenceFile.loadChanged()) ?? (changedKeys ? {} : null);
    if (!raw) return;
    const openAIKeys = sharedKeys
      ? perKernel((engine) => sharedKey(engine, 'openai'))
      : perKernel((engine) => untracked(preferences).kernelOpenAI[engine].key);
    const current = untracked(preferences);
    const next = parsePreferences(overlay(JSON.parse(stored(current)), raw));
    const kernelOpenAI = perKernel((engine) => ({
      ...next.kernelOpenAI[engine],
      key: openAIKeys[engine],
    }));
    preferenceFileError.set(null);
    await loadCustomServiceKeys(next.customServices);
    preferences.set({ ...next, kernelOpenAI, openai: kernelOpenAI[next.engine] });
    setColorScheme(next.appearance);
  } catch (error) {
    preferenceFileError.set(message(error));
  }
}

/** Makes `next` the preferences and saves them: the settings Electron has too into its file, only
 * those that changed. */
function commit(next: Preferences): void {
  const before = JSON.parse(stored(untracked(preferences))) as Record<string, unknown>;
  const text = stored(next);
  preferences.set(next);
  void Storage.setItem(PREFERENCES_KEY, text);
  const after = JSON.parse(text) as Record<string, unknown>;
  preferenceFile
    .update((raw) => applyChanges(raw, before, after))
    .then(
      () => preferenceFileError.set(null),
      (error: unknown) => preferenceFileError.set(message(error)),
    );
}

/** Reads the custom services' API keys from the Keychain into `customServiceKeys`. */
export async function loadCustomServiceKeys(services: CustomService[]): Promise<void> {
  const keys = await Promise.all(
    services.map(async (service) => {
      if (sharedKeys) return [service.id, sharedKey('custom', service.id)] as const;
      const key = await Keychain.get(customServiceAccount(service.id)).catch((error: unknown) => {
        keychainError.set(error instanceof Error ? error.message : String(error));
        return null;
      });
      return [service.id, key ?? ''] as const;
    }),
  );
  customServiceKeys.set(Object.fromEntries(keys));
}

/** Saves a custom service's API key in the Keychain (empty deletes it). */
export function setCustomServiceKey(id: string, key: string): void {
  customServiceKeys.update((keys) => ({ ...keys, [id]: key.trim() }));
  saveKey('custom', id, key.trim()).then(
    () => keychainError.set(null),
    (error: unknown) => keychainError.set(error instanceof Error ? error.message : String(error)),
  );
}

/** A selected service's id: a custom service's own, else the built-in service's. */
export function selectedServiceId(prefs: Pick<Preferences, 'service' | 'customService'>): string {
  return prefs.service === 'openai' && prefs.customService ? prefs.customService : prefs.service;
}

/** What a selected service's id is in `service` and `customService`; one that is neither
 * built in nor among `custom` falls back to Automatic, as Electron's `translationServiceFor`. */
function serviceFields(
  id: unknown,
  custom: readonly CustomService[],
): Pick<Preferences, 'service' | 'customService'> {
  if (typeof id === 'string' && custom.some((entry) => entry.id === id))
    return { service: 'openai', customService: id };
  return { service: oneOf(SUPPORTED_SERVICES, id, 'auto'), customService: '' };
}

/** The saved services per kernel. Preferences saved before each kernel had its own give every
 * kernel the single service they held. */
function parseKernelServices(
  value: Record<string, unknown>,
  custom: readonly CustomService[],
): Record<Engine, string> {
  const saved = record(value.kernelServices);
  const single =
    value.service === 'openai' && custom.some((entry) => entry.id === value.customService)
      ? value.customService
      : value.service;
  const of = (engine: Engine) =>
    selectedServiceId(serviceFields(value.kernelServices ? saved[engine] : single, custom));
  return perKernel(of);
}

/** Changes one preference and saves them all. Choosing a kernel brings back its service;
 * choosing a service sets the current kernel's. */
export function setPreference<K extends keyof Preferences>(key: K, value: Preferences[K]): void {
  const next = { ...preferences(), [key]: value };
  if (key === 'service') {
    next.customService = '';
    next.kernelServices = { ...next.kernelServices, [next.engine]: next.service };
  }
  if (key === 'openai') next.kernelOpenAI = { ...next.kernelOpenAI, [next.engine]: next.openai };
  if (key === 'engine' || key === 'kernelOpenAI') next.openai = next.kernelOpenAI[next.engine];
  if (key === 'customServices')
    next.kernelServices = parseKernelServices({ ...next }, next.customServices);
  if (key === 'engine' || key === 'customServices' || key === 'kernelServices')
    Object.assign(next, serviceFields(next.kernelServices[next.engine], next.customServices));
  commit(next);
  if (key === 'appearance') setColorScheme(next.appearance);
}

/** Changes one of a kernel's OpenAI-compatible fields; the API key goes to the Keychain. */
export function setOpenAI(
  field: keyof OpenAISettings,
  value: string,
  engine: Engine = preferences().engine,
): void {
  const { kernelOpenAI } = preferences();
  setPreference('kernelOpenAI', {
    ...kernelOpenAI,
    [engine]: { ...kernelOpenAI[engine], [field]: value },
  });
  if (field !== 'key') return;
  saveKey(engine, 'openai', value.trim()).then(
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
  if (prefs.service === 'chatgpt-subscription')
    return { id: prefs.service, values: { model: prefs.chatGPTModel } };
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
      : prefs.service === 'chatgpt-subscription'
        ? `chatgpt-subscription(${prefs.chatGPTModel})`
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
  const current = preferences();
  const next = {
    ...current,
    service: 'openai' as const,
    customService: id,
    kernelServices: { ...current.kernelServices, [current.engine]: id || 'openai' },
  };
  commit(next);
}
