import { computed, resource, signal, untracked } from 'nsh';
import { backendState, type EngineId, engineServices } from '../backend';
import {
  customServiceComplete,
  customServiceKeys,
  ENGINES,
  glossaryEntries,
  preferences,
  selectedServiceId,
  SUPPORTED_SERVICES,
  type ServiceSelection,
  type TranslationProfile,
} from '../settings/preferences';
import { serviceSelectable } from '../settings/chatgpt';
import { activeEngine, engineSelectable } from './engines';

/** One side of Compare Translations: the kernel and the service that translate it. `service`
 * is a service id of the kernel's catalog, or a custom service's id. */
export interface CompareLane {
  engine: EngineId;
  service: string;
}

/** Whether Compare Translations shows. */
export const compareOpen = signal(false);
export const compareLeft = signal<CompareLane | null>(null);
export const compareRight = signal<CompareLane | null>(null);

/** The service the reader uses now, as a compare side names it. */
function currentService(): string {
  return selectedServiceId(untracked(preferences));
}

/** Translation › Compare…: opens the comparison with the left side on the current kernel and
 * service; the right side waits for a choice. */
export function openCompare(): void {
  compareLeft.set({ engine: untracked(activeEngine), service: currentService() });
  compareRight.set(null);
  compareOpen.set(true);
}

export function closeCompare(): void {
  compareOpen.set(false);
}

export const compareKernels: readonly EngineId[] = ENGINES;

const catalogs = new Map<EngineId, ReturnType<typeof catalogResource>>();

function catalogResource(engine: EngineId) {
  return resource(
    () => (backendState().status === 'ready' ? engine : null),
    (id) => engineServices(id).then((body) => body.services ?? []),
  );
}

/** A kernel's service catalog (`/api/engines/:id/services`), loaded once. */
function catalog(engine: EngineId) {
  let entry = catalogs.get(engine);
  if (!entry) {
    entry = untracked(() => catalogResource(engine));
    catalogs.set(engine, entry);
  }
  return entry;
}

/** The service of each Python kernel's catalog that runs custom services (Electron's
 * `customBackendFor`): a kernel without it offers none. */
const CUSTOM_BACKENDS: Partial<Record<EngineId, string>> = {
  pdf_math_fast: 'openailiked',
  pdf_math_precise: 'openaicompatible',
};

const BUILT_IN_LABELS: Record<string, string> = {
  auto: 'Automatic',
  'siliconflow-free': 'SiliconFlow free',
  'apple-local': 'Apple Translation',
  openai: 'OpenAI-compatible',
  'chatgpt-subscription': 'ChatGPT Subscription',
};

/** The services a side can pick for `engine`, as Electron's `compareServiceOptions`: those that
 * run as configured (no required field, or the OpenAI-compatible service with a key) and the
 * custom services. `null` while the catalog loads. */
export function compareServiceOptions(engine: EngineId): { value: string; title: string }[] | null {
  const prefs = preferences();
  const keys = customServiceKeys();
  const hasKey = prefs.kernelOpenAI[engine].key.trim() !== '';
  const custom = prefs.customServices
    .filter((entry) => customServiceComplete(entry, keys[entry.id] ?? ''))
    .map((entry) => ({ value: entry.id, title: entry.name || entry.id }));
  if (engine === 'pdf_inspector') {
    const ids = SUPPORTED_SERVICES.filter(
      (id) => serviceSelectable(id) && (id !== 'openai' || hasKey),
    );
    return [...ids.map((id) => ({ value: id, title: BUILT_IN_LABELS[id] ?? id })), ...custom];
  }
  const list = catalog(engine)();
  if (!list) return null;
  const options = list.flatMap((service) => {
    if (service.id === 'chatgpt-subscription')
      return serviceSelectable(service.id)
        ? [{ value: service.id, title: BUILT_IN_LABELS[service.id] }]
        : [];
    if (service.id === 'openai')
      return hasKey ? [{ value: 'openai', title: BUILT_IN_LABELS.openai }] : [];
    if ((service.fields ?? []).some((field) => field.required)) return [];
    const label = (service as { label?: string }).label;
    return [{ value: service.id, title: BUILT_IN_LABELS[service.id] ?? label ?? service.id }];
  });
  const backend = CUSTOM_BACKENDS[engine];
  return [...options, ...(list.some((service) => service.id === backend) ? custom : [])];
}

/** Electron's `defaultService`: the service selected for `engine`, or the first a side offers
 * when that one is not among them. */
export function compareDefaultService(engine: EngineId): string {
  const options = compareServiceOptions(engine);
  const preferred = preferences().kernelServices[engine];
  return !options?.length || options.some((option) => option.value === preferred)
    ? preferred
    : options[0].value;
}

/** Whether a side can translate with `engine` now (`pdf_inspector`, or an installed kernel). */
export function compareKernelReady(engine: EngineId): boolean {
  return engineSelectable(engine);
}

function selection({ engine, service }: CompareLane): ServiceSelection {
  const prefs = untracked(preferences);
  const custom = prefs.customServices.find((entry) => entry.id === service);
  if (custom) {
    const values: Record<string, string> = {};
    const key = untracked(customServiceKeys)[custom.id]?.trim();
    if (key) values.key = key;
    if (custom.model.trim()) values.model = custom.model.trim();
    if (custom.baseUrl.trim()) values.base_url = custom.baseUrl.trim();
    return { id: custom.id as `custom-${string}`, values };
  }
  if (service === 'openai') {
    const values: Record<string, string> = {};
    const { key, model, baseUrl } = prefs.kernelOpenAI[engine];
    if (key.trim()) values.key = key.trim();
    if (model.trim()) values.model = model.trim();
    if (baseUrl.trim()) values.base_url = baseUrl.trim();
    return { id: 'openai', values };
  }
  if (service === 'chatgpt-subscription')
    return { id: service, values: { model: prefs.chatGPTModel } };
  return { id: service as ServiceSelection['id'] };
}

/** The kernel and translation profile a side's pages translate with: the reader's languages,
 * glossary and parallelism, with the side's own service. */
export function laneJobSettings(lane: CompareLane): {
  engine: EngineId;
  profile: TranslationProfile;
} {
  const prefs = preferences();
  const custom = prefs.customServices.find((entry) => entry.id === lane.service);
  const openai = prefs.kernelOpenAI[lane.engine];
  const service = custom
    ? `${custom.id}(${custom.model.trim()}@${custom.baseUrl.trim()})`
    : lane.service === 'openai'
      ? `openai(${openai.model.trim()}@${openai.baseUrl.trim()})`
      : lane.service === 'chatgpt-subscription'
        ? `chatgpt-subscription(${prefs.chatGPTModel})`
        : lane.service;
  const glossary = glossaryEntries(prefs.glossaries);
  const terms = glossary.length ? `|g:${JSON.stringify(glossary)}` : '';
  return {
    engine: lane.engine,
    profile: {
      key: `${prefs.sourceLanguage}>${prefs.targetLanguage}|${service}${terms}`,
      language: prefs.targetLanguage,
      sourceLanguage: prefs.sourceLanguage,
      translationService: selection(lane),
      reuseTranslations: prefs.reuseTranslations,
      concurrency: prefs.concurrency,
      glossary,
    },
  };
}

/** Whether Translation › Compare… applies: the setting is on and a document shows. */
export const compareAvailable = computed(() => preferences().translationCompareEnabled);
