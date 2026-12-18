/** Electron's `reader-preferences.json` (`electron/main/services/preferences.mjs`) as this app
 * reads and writes it. The module imports nothing from NSH, so plain node can test it against
 * Electron's own service.
 *
 * Both apps own the file: a write reads it again and changes only the keys the user changed, so
 * settings this app does not know, and services only Electron offers, stay as they are. */

type Json = Record<string, unknown>;

export interface PreferenceFileIO {
  read: () => Promise<string | null>;
  write: (text: string) => Promise<void>;
  modified: () => Promise<number | null>;
}

const ENGINES = ['pdf_inspector', 'pdf_math_fast', 'pdf_math_precise'] as const;
/** The names each kernel gives the fields of its OpenAI service, as Electron's profiles and
 * credentials keep them (`/api/engines/:id/services`). */
export const OPENAI_FIELDS = {
  pdf_inspector: { key: 'key', model: 'model', baseUrl: 'base_url' },
  pdf_math_fast: { key: 'api_key', model: 'model', baseUrl: 'base_url' },
  pdf_math_precise: { key: 'openai_api_key', model: 'openai_model', baseUrl: 'openai_base_url' },
} as const;
const MAX_CUSTOM_SERVICES = 32;
const MAX_GLOSSARIES = 50;

const same = (name: string): [string, string[]] => [name, [name]];
const grouped = (group: string, names: string[]): [string, string[]][] =>
  names.map((name) => [name, [group, name]]);

/** Electron's keys whose value is the same here, each with its place in the app's preferences. */
export const PLAIN_KEYS: readonly [string, string[]][] = [
  ['language', ['targetLanguage']],
  ['uiLanguage', ['interfaceLanguage']],
  ...[
    'engine',
    'sourceLanguage',
    'translationMode',
    'pageConcurrency',
    'concurrency',
    'reuseTranslations',
    'interactionMode',
    'documentOpenMode',
    'appearance',
    'interfaceStyle',
    'reduceTransparency',
    'reduceMotion',
    'glossaries',
    'skipReferences',
    'documentLanguageDetection',
    'jevApiToken',
    'paragraphContinuationDetection',
    'coverOriginalText',
    'translationCompareEnabled',
    'optimizeParagraphGaps',
    'topicSentenceDetection',
    'kernelAdvancedOptions',
    'showKernelToolbarShortcut',
    'translationErrorDismissals',
    'autoAlignDocumentWidth',
    'restoreDocuments',
    'forceSmoothScrolling',
    'smoothScrollingMouseOnly',
    'autoHideHeader',
    'reduceResourceUsage',
    'reduceBackgroundFrameRate',
    'autoCheckUpdates',
    'defaultPageCropEnabled',
    'defaultPageCropX',
    'defaultPageCropY',
    'companionDiscoveryEnabled',
    'epubEnabled',
    'automatic',
    'shortcutBindings',
  ].map(same),
  ['remoteKernelEnabled', ['remoteKernel', 'enabled']],
  ['remoteKernelUrl', ['remoteKernel', 'url']],
  ['remoteKernelService', ['remoteKernel', 'service']],
  ...grouped('general', ['cacheLimitMB', 'recentMagicZoomEnabled']),
  ...grouped('display', ['accentColor', 'appIcon', 'reducePadding', 'layoutVisible', 'windowMode']),
  ...grouped('readingAids', [
    'emphasizeTopicSentences',
    'emphasizeInformation',
    'emphasizeResearchFindings',
    'emphasizeOrdinals',
    'emphasizeKeyVerbs',
    'emphasizeLogicalConnectives',
    'bionicReading',
    'bionicFixedLength',
    'bionicOriginalOnly',
    'tfidfWeightingEnabled',
    'tocGenerationEnabled',
    'outlineTopicSentencesEnabled',
    'watermarkRemovalEnabled',
    'formulaOcrEnabled',
    'ultraFastSerif',
    'ultraFastFont',
    'originalSansFont',
    'originalSerifFont',
    'originalMonoFont',
    'translatedSansFont',
    'translatedSerifFont',
    'translatedMonoFont',
    'originalCjkSansFont',
    'originalCjkSerifFont',
    'originalCjkMonoFont',
    'translatedCjkSansFont',
    'translatedCjkSerifFont',
    'translatedCjkMonoFont',
    'recentDocumentFonts',
  ]),
];

/** Electron's keys handled elsewhere or with a shape of their own. `direction`, `columns`, `fit`
 * and `zoom` are the layout new documents open with (`session.ts`). */
export const OTHER_KEYS = [
  'translationServices',
  'customTranslationServices',
  'translationServiceHistory',
  'direction',
  'columns',
  'fit',
  'zoom',
] as const;

function record(value: unknown): Json {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** One line within Electron's limits, as `isValidServiceValue` and `validCustomService` ask. */
function line(value: unknown, limit = 2048): string {
  return text(value)
    .replace(/[\r\n\0]/g, '')
    .slice(0, limit);
}

const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function at(value: unknown, path: string[]): unknown {
  return path.reduce<unknown>((item, name) => record(item)[name], value);
}

function withValue(value: Json, [name, ...rest]: string[], item: unknown): Json {
  return { ...value, [name]: rest.length ? withValue(record(value[name]), rest, item) : item };
}

/** The file's object; an error when it exists but is not one, so it is never replaced. */
export function parseFile(source: string | null): Json | null {
  if (source === null) return null;
  const value: unknown = JSON.parse(source);
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('reader-preferences.json is not an object.');
  return value as Json;
}

function customFromElectron(value: unknown): Json[] {
  return (Array.isArray(value) ? value : []).map((item) => {
    const { base_url, ...rest } = record(item);
    return { ...rest, baseUrl: text(base_url) };
  });
}

function customToElectron(value: unknown): Json[] {
  return (Array.isArray(value) ? value : []).map((item) => {
    const entry = record(item);
    return {
      id: entry.id,
      name: line(entry.name, 80),
      base_url: line(entry.baseUrl),
      model: line(entry.model),
    };
  });
}

/** A service's saved fields in a kernel's `translationServices` entry. */
function profile(config: Json, service: string): Json {
  const saved = record(record(record(config.profiles)[service]).values);
  return Object.keys(saved).length || config.id !== service ? saved : record(config.values);
}

/** `saved` (this app's preferences as JSON) with every setting the file holds laid over it. */
export function overlay(saved: Json, raw: Json): Json {
  let next = { ...saved };
  for (const [key, path] of PLAIN_KEYS)
    if (Object.hasOwn(raw, key)) next = withValue(next, path, raw[key]);
  if (Object.hasOwn(raw, 'customTranslationServices'))
    next.customServices = customFromElectron(raw.customTranslationServices);
  const services = record(raw.translationServices);
  const selected = { ...record(next.kernelServices) };
  const openai = { ...record(next.kernelOpenAI) };
  let model = '';
  for (const engine of ENGINES) {
    if (!services[engine]) continue;
    const config = record(services[engine]);
    if (typeof config.id === 'string') selected[engine] = config.id;
    const values = profile(config, 'openai');
    openai[engine] = {
      ...record(openai[engine]),
      model: text(values[OPENAI_FIELDS[engine].model]),
      baseUrl: text(values[OPENAI_FIELDS[engine].baseUrl]),
    };
    const chosen = text(profile(config, 'chatgpt-subscription').model);
    if (chosen && (!model || engine === next.engine)) model = chosen;
  }
  if (Object.keys(selected).length) next.kernelServices = selected;
  if (Object.keys(openai).length) next.kernelOpenAI = openai;
  if (model) next.chatGPTModel = model;
  return next;
}

/** The fields Electron keeps of one service: what the file has, with `values` changed; emptied
 * ones are removed. */
function withProfile(config: Json, service: string, values: Json): Json {
  const merged = { ...profile(config, service), ...values };
  for (const key of Object.keys(merged)) if (merged[key] === '') delete merged[key];
  return {
    ...config,
    ...(config.id === service ? { values: merged } : {}),
    profiles: { ...record(config.profiles), [service]: { values: merged } },
  };
}

/** `raw` with what changed between two states of this app's preferences, in Electron's shape.
 * The same object when nothing the file holds changed. */
export function applyChanges(raw: Json, before: Json, after: Json): Json {
  const next = { ...raw };
  for (const [key, path] of PLAIN_KEYS) {
    const value = at(after, path);
    if (value !== undefined && !equal(at(before, path), value)) next[key] = value;
  }
  if (!equal(before.customServices, after.customServices))
    next.customTranslationServices = customToElectron(after.customServices);
  const services = { ...record(raw.translationServices) };
  for (const engine of ENGINES) {
    const current = record(services[engine]);
    let config: Json = { ...current, id: text(current.id) || 'auto' };
    let changed = false;
    const id = at(after, ['kernelServices', engine]);
    if (typeof id === 'string' && id !== at(before, ['kernelServices', engine])) {
      config = { ...config, id, values: {} };
      config.values = profile(config, id);
      changed = true;
    }
    const was = record(at(before, ['kernelOpenAI', engine]));
    const now = record(at(after, ['kernelOpenAI', engine]));
    if (text(was.model) !== text(now.model) || text(was.baseUrl) !== text(now.baseUrl)) {
      config = withProfile(config, 'openai', {
        [OPENAI_FIELDS[engine].model]: line(now.model),
        [OPENAI_FIELDS[engine].baseUrl]: line(now.baseUrl),
      });
      changed = true;
    }
    if (text(before.chatGPTModel) !== text(after.chatGPTModel)) {
      config = withProfile(config, 'chatgpt-subscription', { model: line(after.chatGPTModel) });
      changed = true;
    }
    if (changed) services[engine] = config;
  }
  if (!equal(record(raw.translationServices), services)) next.translationServices = services;
  return equal(raw, next) ? raw : next;
}

const endpoint = (service: Json, url: string) =>
  `${text(service[url]).trim().replace(/\/+$/, '')} ${text(service.model).trim()}`;

/** Adds to the file what only this app has, once, when it first shares the file: settings the
 * file lacks, custom services and glossaries. Electron's values win. `ids` gives the Electron id
 * of each custom service both apps had under different ids. */
export function moveInto(raw: Json, saved: Json): { raw: Json; ids: Record<string, string> } {
  const ids: Record<string, string> = {};
  const services = customToElectron(raw.customTranslationServices ? [] : saved.customServices);
  const custom = Array.isArray(raw.customTranslationServices)
    ? [...(raw.customTranslationServices as Json[])]
    : services;
  if (Array.isArray(raw.customTranslationServices))
    for (const service of customToElectron(saved.customServices)) {
      if (custom.some((entry) => entry.id === service.id)) continue;
      const twin = custom.find(
        (entry) => endpoint(entry, 'base_url') === endpoint(service, 'base_url'),
      );
      if (twin) ids[text(service.id)] = text(twin.id);
      else if (custom.length < MAX_CUSTOM_SERVICES) custom.push(service);
    }
  const missing = applyChanges({}, {}, saved);
  const next: Json = { ...missing, ...raw };
  if (custom.length || raw.customTranslationServices) next.customTranslationServices = custom;
  if (Array.isArray(raw.glossaries) && Array.isArray(saved.glossaries)) {
    const known = new Set(raw.glossaries.map((library) => record(library).id));
    next.glossaries = [
      ...raw.glossaries,
      ...saved.glossaries.filter((library) => !known.has(record(library).id)),
    ].slice(0, Math.max(MAX_GLOSSARIES, raw.glossaries.length));
  }
  return { raw: equal(raw, next) ? raw : next, ids };
}

/** The file with one queue for everything that reads or writes it. */
export function createPreferenceFile(io: PreferenceFileIO) {
  let queue: Promise<unknown> = Promise.resolve();
  let seen: number | null | undefined;
  function queued<T>(task: () => Promise<T>): Promise<T> {
    const result = queue.then(task);
    queue = result.catch(() => undefined);
    return result;
  }
  return {
    /** The file's object, or `null` without a file. */
    load: () =>
      queued(async () => {
        const modified = await io.modified();
        const raw = parseFile(await io.read());
        seen = modified;
        return raw;
      }),
    /** The file's object when something else wrote it since it was last read or written. */
    loadChanged: () =>
      queued(async () => {
        const modified = await io.modified();
        if (modified === seen) return null;
        const raw = parseFile(await io.read());
        seen = modified;
        return raw;
      }),
    /** Reads the file, changes it with `change` and writes it unless that returns it as it was. */
    update: (change: (raw: Json) => Json) =>
      queued(async () => {
        const modified = await io.modified();
        const raw = parseFile(await io.read()) ?? {};
        const next = change(raw);
        if (next === raw) return;
        await io.write(JSON.stringify(next));
        if (modified === seen) seen = await io.modified();
      }),
    flush: () => queue.then(() => undefined),
  };
}
