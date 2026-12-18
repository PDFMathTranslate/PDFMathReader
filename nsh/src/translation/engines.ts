import { computed, effect, signal, untracked } from 'nsh';
import {
  backendState,
  engineServices,
  type EngineId,
  type EnginesReport,
  type EngineState,
  errorMessage,
  fetchEngines,
  installEngineRuntime,
  installUvRuntime,
} from '../backend';
import { preferences, type ServiceSelection } from '../settings/preferences';

/** The translation kernels as `/api/engines` last reported them, and what
 * this app is doing about them. A kernel is selectable when `engines[id]`
 * is `available`; `pdf_inspector` always is once the backend runs.
 * `installing` names the kernel (or `uv`) being installed now; `error` is the
 * last refresh's or install's failure. */
export interface EngineAvailability {
  checked: boolean;
  uv: EnginesReport['uv'] | null;
  engines: Partial<Record<EngineId, EngineState>>;
  installing: EngineId | 'uv' | null;
  error: string | null;
}

export const engineAvailability = signal<EngineAvailability>({
  checked: false,
  uv: null,
  engines: {},
  installing: null,
  error: null,
});

/** Whether `id` can be chosen in the settings now. */
export function engineSelectable(id: EngineId): boolean {
  if (id === 'pdf_inspector') return true;
  return engineAvailability().engines[id]?.available === true;
}

/** The kernel translations use: the chosen one, as Electron's `engine`. A Python kernel that is
 * not available translates nothing: its pages wait (`engineReady`) and the toolbar reports the
 * failure (`kernelUnavailable`), rather than another kernel translating in its place. */
export const activeEngine = computed<EngineId>(() => preferences().engine as EngineId);

/** Whether pages of `id` can be translated now: `pdf_inspector`, or a kernel the backend reports
 * available. */
export function engineReady(id: EngineId): boolean {
  return engineSelectable(id);
}

/** Why the chosen Python kernel cannot translate, once the kernels have been checked (Electron's
 * `engineState` watch: the kernel's `reason`, else "Check kernel availability first."); `null`
 * while it can, for `pdf_inspector` and before the check. */
export const kernelUnavailable = computed<string | null>(() => {
  const engine = activeEngine();
  const state = engineAvailability();
  if (engine === 'pdf_inspector' || state.installing) return null;
  if (!state.checked) return state.error;
  const report = state.engines[engine];
  return report?.available ? null : (report?.reason ?? '');
});

/** Takes in the backend's kernel report; a reply without the lists (an older backend, a stub)
 * reports no kernels rather than failing. */
function report(report: EnginesReport): void {
  const engines = Array.isArray(report?.engines) ? report.engines : [];
  engineAvailability.update((state) => ({
    ...state,
    checked: true,
    uv: report?.uv ?? state.uv,
    engines: Object.fromEntries(engines.map((engine) => [engine.id, engine])),
    error: null,
  }));
}

let refreshing: Promise<void> | null = null;

/** Asks the backend for the kernels' states again. */
export function refreshEngines(): Promise<void> {
  refreshing ??= fetchEngines()
    .then(report, (error: unknown) =>
      engineAvailability.update((state) => ({ ...state, error: errorMessage(error) })),
    )
    .finally(() => (refreshing = null));
  return refreshing;
}

/** Installs a Fast or Precise kernel with uv, installing uv first when the
 * backend finds none (both from the network: astral.sh, PyPI and, for Fast,
 * GitHub). Resolves with the kernel's state; the failure is also kept in
 * `engineAvailability().error`. */
export async function installEngine(
  id: Exclude<EngineId, 'pdf_inspector'>,
  options: { reinstall?: boolean; source?: 'release' | 'git' } = {},
): Promise<EngineState> {
  if (untracked(engineAvailability).installing) throw new Error('An installation is running.');
  const set = (installing: EngineAvailability['installing'], error: string | null = null) =>
    engineAvailability.update((state) => ({ ...state, installing, error }));
  try {
    if (!untracked(engineAvailability).uv?.available) {
      set('uv');
      const uv = await installUvRuntime();
      engineAvailability.update((state) => ({ ...state, uv }));
    }
    set(id);
    const state = await installEngineRuntime(id, options);
    engineAvailability.update((current) => ({
      ...current,
      engines: { ...current.engines, [id]: state },
    }));
    set(null);
    return state;
  } catch (error) {
    set(null, errorMessage(error));
    throw error;
  } finally {
    void refreshEngines();
  }
}

effect(() => {
  if (backendState().status === 'ready') untracked(() => void refreshEngines());
});

const catalogs = new Map<EngineId, Promise<{ id: string; fields?: { id: string }[] }[]>>();

/** The service selection a Python kernel takes for `selection`. The app keeps
 * the OpenAI-compatible service as `pdf_inspector` names its fields (`key`,
 * `base_url`, `model`); each kernel names them its own way (`api_key`,
 * `openai_api_key`, …), as `/api/engines/:id/services` lists them. */
export async function kernelService(
  engine: Exclude<EngineId, 'pdf_inspector'>,
  selection: ServiceSelection,
): Promise<ServiceSelection> {
  if (selection.id !== 'openai' || !selection.values) return selection;
  let catalog = catalogs.get(engine);
  if (!catalog) {
    catalog = engineServices(engine).then((body) => body.services ?? []);
    catalogs.set(engine, catalog);
    catalog.catch(() => catalogs.delete(engine));
  }
  const fields = (await catalog).find((service) => service.id === 'openai')?.fields ?? [];
  const pick = (pattern: RegExp) => fields.find((field) => pattern.test(field.id))?.id;
  const names: Record<string, string | undefined> = {
    key: pick(/(^|_)(api_)?key$/i),
    base_url: pick(/base_url$/i),
    model: pick(/(^|_)model$/i),
  };
  const values: Record<string, string> = {};
  for (const [name, value] of Object.entries(selection.values)) {
    const field = names[name];
    if (field) values[field] = value;
  }
  return { id: 'openai', values };
}
