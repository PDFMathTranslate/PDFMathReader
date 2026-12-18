import { effect, lifecycle, untracked } from 'nsh';
import { UserData } from 'pdf-native';
import { backendState, translationVersions } from '../backend';
import { recentsError, reloadRecents } from '../library';
import { reloadAnnotations } from '../annotations/state';
import { reloadQuickLinks } from '../navigation/quick-links';
import { currentDocument, notice, parkedWindows, savedShowTranslations, tabs } from '../session';
import {
  backendDocument,
  reschedule,
  restoreStoppedTasks,
  setCurrentDocument,
} from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import { engineSelectable, refreshEngines } from '../translation/engines';
import {
  loadDocumentTranslations,
  rememberDocumentTranslation,
  rememberedTranslation,
  selectableService,
} from '../translation/remembered';
import { serviceSelectable } from './chatgpt';
import {
  type DocumentOpenMode,
  LANGUAGES,
  loadSavedPreferences,
  preferenceFileError,
  preferences,
  reloadSharedPreferences,
  setPreference,
  translationScope,
  useCustomService,
} from './preferences';
import { st } from './strings';

let applied = false;

/** Whether a document opens showing its translation, as Electron's `importFile` decides: as it
 * was last read, else as New document opens in says; Manual always opens the original. */
export function opensTranslated(mode: DocumentOpenMode, saved: boolean | null): boolean {
  if (mode === 'manual') return false;
  return saved ?? mode === 'translation';
}

function openDocumentIds(): Set<string> {
  const ids = new Set<string>();
  for (const tab of [...tabs(), ...parkedWindows().flatMap((entry) => entry.tabs)]) {
    const doc = tab.document();
    if (doc) ids.add(doc.id);
  }
  return ids;
}

/** A kernel and language a document's translations were made in. */
export interface CachedVersion {
  engine: string;
  language: string;
}

/** Electron's `openOrder`: the version of the current kernel and language first, when it is
 * cached, then the others as the backend lists them (newest first). */
export function cachedOpenOrder<T extends CachedVersion>(
  versions: T[],
  current: CachedVersion,
): T[] {
  const same = (version: T) =>
    version.engine === current.engine && version.language === current.language;
  return [...versions.filter(same), ...versions.filter((version) => !same(version))];
}

/** Electron's `documentOpenOrder`: a document reopened with its remembered kernel opens only that
 * kernel's versions, so another kernel's cache cannot switch it. */
export function documentOpenOrder<T extends CachedVersion>(
  versions: T[],
  current: CachedVersion,
  restored: boolean,
): T[] {
  const order = cachedOpenOrder(versions, current);
  return restored ? order.filter((version) => version.engine === current.engine) : order;
}

/** Puts back the kernel and service document `id` was last read with; `false` when it was not
 * read before, its kernel cannot run here, or another document is shown by now. */
async function restoreRemembered(id: string): Promise<boolean> {
  const last = rememberedTranslation(id);
  if (!last) return false;
  if (last.engine !== 'pdf_inspector') {
    await refreshEngines().catch(() => undefined);
    if (!untracked(() => engineSelectable(last.engine))) return false;
  }
  if (untracked(currentDocument)?.id !== id) return false;
  if (last.engine !== untracked(preferences).engine) setPreference('engine', last.engine);
  const prefs = untracked(preferences);
  const service = selectableService(last.service, prefs.customServices, (id) =>
    untracked(() => serviceSelectable(id)),
  );
  if (service?.customService) {
    if (prefs.service !== 'openai' || prefs.customService !== service.customService)
      useCustomService(service.customService);
  } else if (service && (prefs.service !== service.service || prefs.customService)) {
    setPreference('service', service.service);
  }
  return true;
}

/** Restores a document just opened to the kernel and service it was last read with and to its
 * cached version, then remembers what it is read with now. */
async function openTranslation(id: string): Promise<void> {
  const restored = await restoreRemembered(id);
  await openCachedVersion(id, restored);
  if (untracked(currentDocument)?.id === id)
    rememberDocumentTranslation(id, untracked(preferences));
}

/** Electron's `openCachedVersion` for a document just opened: the first cached version whose
 * kernel can run here (`pdf_inspector`, or an installed Fast or Precise) becomes the kernel and
 * target language, and the document shows its translation. Nothing changes without one, or once
 * another document is shown. */
async function openCachedVersion(id: string, restored: boolean): Promise<void> {
  let versions: Awaited<ReturnType<typeof translationVersions>>;
  try {
    versions = await translationVersions(await backendDocument(id));
  } catch {
    return;
  }
  if (!versions.length) return;
  if (versions.some((version) => version.engine !== 'pdf_inspector'))
    await refreshEngines().catch(() => undefined);
  const prefs = untracked(preferences);
  const order = documentOpenOrder(
    versions,
    { engine: prefs.engine, language: prefs.targetLanguage },
    restored,
  );
  const version = order.find(
    (entry) =>
      LANGUAGES.some((language) => language.name === entry.language) &&
      (entry.engine === 'pdf_inspector' || untracked(() => engineSelectable(entry.engine))),
  );
  if (!version || untracked(currentDocument)?.id !== id) return;
  if (version.engine !== prefs.engine) setPreference('engine', version.engine);
  if (version.language !== prefs.targetLanguage) setPreference('targetLanguage', version.language);
  if (!untracked(showTranslations)) showTranslations.set(true);
  setCurrentDocument(id);
}

/** Takes over what the Electron app wrote each time this app becomes active, says once when that
 * app is running too, and shows why the shared settings file could not be used. */
export function followSharedData(): void {
  effect(() => {
    if (lifecycle() === 'active')
      untracked(() => {
        void reloadSharedPreferences();
        void reloadRecents().then(reloadAnnotations).then(reloadQuickLinks);
      });
  });
  effect(() => {
    const error = preferenceFileError() ?? recentsError();
    if (error) untracked(() => notice.set(st('sharedSettingsFailed', { error })));
  });
  if (UserData.electronRunning()) notice.set(st('otherAppRunning'));
}

/** Reads the saved preferences (which apply the appearance), then keeps the
 * app following them: the scheduler's scope and parallelism, and whether a
 * document just opened shows its translation (`opensTranslated`); switching to a document
 * already open in a tab leaves it as it is. */
export async function loadPreferences(): Promise<void> {
  await Promise.all([loadSavedPreferences(), loadDocumentTranslations()]);
  if (applied) return;
  applied = true;
  restoreStoppedTasks();
  effect(() => {
    translationScope();
    preferences().pageConcurrency;
    untracked(reschedule);
  });
  const choice = () => {
    const { engine, service, customService } = preferences();
    return `${engine}|${service}|${customService}`;
  };
  let chosen = untracked(choice);
  effect(() => {
    const next = choice();
    if (next === chosen) return;
    chosen = next;
    const doc = untracked(currentDocument);
    if (doc) rememberDocumentTranslation(doc.id, untracked(preferences));
  });
  let open = new Set<string>();
  let cacheCheck: string | null = null;
  effect(() => {
    const doc = currentDocument();
    const before = open;
    open = openDocumentIds();
    if (!doc) return;
    if (before.has(doc.id)) {
      queueMicrotask(() => setCurrentDocument(doc.id));
      return;
    }
    const mode = untracked(() => preferences().documentOpenMode);
    const show = opensTranslated(mode, savedShowTranslations(doc.id));
    cacheCheck = doc.id;
    queueMicrotask(() => {
      showTranslations.set(show);
      setCurrentDocument(doc.id, mode === 'manual' && !show);
    });
  });
  effect(() => {
    const ready = backendState().status === 'ready';
    const doc = currentDocument();
    if (!ready || !doc || cacheCheck !== doc.id) return;
    cacheCheck = null;
    const id = doc.id;
    queueMicrotask(() => void openTranslation(id));
  });
}

/** Chooses the language translations are made in. */
export function chooseTargetLanguage(name: string): void {
  setPreference('targetLanguage', name);
}
