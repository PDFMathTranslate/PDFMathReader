/** The app-wide preferences of the settings pages the shell owns (Performance › Cache, the
 * start page's recents), kept as one object
 * under `preferences().general` so they are parsed and defaulted together. Defaults are
 * Electron's (`preference-state.mjs`). */
export interface GeneralPreferences {
  /** The Recents gallery's covers grow under the pointer, like the Dock. */
  recentMagicZoomEnabled: boolean;
  /** How the start page lists recent documents. */
  recentsView: 'grid' | 'list';
  /** The translation backend's cache limit in MB, `null` for none, as Electron's `cacheLimitMB`. */
  cacheLimitMB: number | null;
}

export const DEFAULT_GENERAL: GeneralPreferences = {
  recentMagicZoomEnabled: false,
  recentsView: 'grid',
  cacheLimitMB: null,
};

/** The cache limits Electron offers, in MB; `null` is unlimited. */
export const CACHE_LIMITS: readonly (number | null)[] = [512, 1024, 2048, 5120, 10240, null];

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Saved general preferences, each value checked and replaced by its default when it is not one
 * the app supports. */
export function parseGeneral(saved: unknown): GeneralPreferences {
  const value = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  const defaults = DEFAULT_GENERAL;
  const limit = value.cacheLimitMB;
  return {
    recentMagicZoomEnabled: flag(value.recentMagicZoomEnabled, defaults.recentMagicZoomEnabled),
    recentsView: value.recentsView === 'list' ? 'list' : 'grid',
    cacheLimitMB: CACHE_LIMITS.includes(limit as number) ? (limit as number) : null,
  };
}
