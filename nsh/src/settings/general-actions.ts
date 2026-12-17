import type { GeneralPreferences } from './general';
import { preferences, setPreference } from './preferences';

/** The general preferences now (reactive). */
export function general(): GeneralPreferences {
  return preferences().general;
}

/** Changes one general preference and saves them all. */
export function setGeneral<K extends keyof GeneralPreferences>(
  key: K,
  value: GeneralPreferences[K],
): void {
  setPreference('general', { ...preferences().general, [key]: value });
}
