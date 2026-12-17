import { effect, untracked } from 'nsh';
import { currentDocument } from '../session';
import { reschedule } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import { loadSavedPreferences, preferences, setPreference, translationScope } from './preferences';

let applied = false;

/** Reads the saved preferences (which apply the appearance), then keeps the
 * app following them: the scheduler's scope and parallelism, and whether a
 * document opened for the first time this session shows its translation
 * ("New document opens in"). */
export async function loadPreferences(): Promise<void> {
  await loadSavedPreferences();
  if (applied) return;
  applied = true;
  effect(() => {
    translationScope();
    preferences().pageConcurrency;
    untracked(reschedule);
  });
  const seen = new Set<string>();
  effect(() => {
    const doc = currentDocument();
    if (!doc || seen.has(doc.id)) return;
    seen.add(doc.id);
    const show = untracked(() => preferences().documentOpenMode) === 'translation';
    queueMicrotask(() => showTranslations.set(show));
  });
}

/** Chooses the language translations are made in. */
export function chooseTargetLanguage(name: string): void {
  setPreference('targetLanguage', name);
}
