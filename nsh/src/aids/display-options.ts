/** Electron's alternate application icons (`shared/app-icons.mjs`), in its order. */
export const APP_ICON_IDS = [
  'base',
  'warm',
  'spring',
  'hist',
  'tech',
  'moon',
  'modern',
  'art',
  'zotero',
] as const;
export type AppIconId = (typeof APP_ICON_IDS)[number];
/** The icon the app ships with. */
export const DEFAULT_APP_ICON: AppIconId = 'base';
/** Dark Mode always shows this icon; the chosen one returns in Light Mode. */
export const DARK_APP_ICON: AppIconId = 'moon';

/** Electron's accent colour choices (`AppearanceSettings.vue`): the system's, then its swatches. */
export const ACCENT_COLORS = [
  'system',
  '#007aff',
  '#af52de',
  '#ff2d55',
  '#ff3b30',
  '#ff9500',
  '#ffcc00',
  '#34c759',
  '#8e8e93',
  '#3d647a',
] as const;

/** Electron's Open documents in: each document in a window of its own, or tabs of one window. */
export const WINDOW_MODES = ['tabs', 'window'] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];

/** Appearance and window settings, under the key `display` of the preferences. The names are
 * Electron's `reader-preferences.json` keys. */
export interface DisplayPreferences {
  /** `system` or a `#rrggbb` colour that tints controls, selections and emphasis. */
  accentColor: string;
  /** The Dock icon. */
  appIcon: AppIconId;
  /** Reading behavior › Reduce padding: pages without gutters or frames. */
  reducePadding: boolean;
  /** Show paragraph boundaries: every paragraph the translation reads is outlined on the page. */
  layoutVisible: boolean;
  /** Open documents in tabs of one window or in windows of their own. Electron opens windows by
   * default; this app was built around its tab bar, so tabs stay its default. */
  windowMode: WindowMode;
}

export const DEFAULT_DISPLAY: DisplayPreferences = {
  accentColor: 'system',
  appIcon: DEFAULT_APP_ICON,
  reducePadding: false,
  layoutVisible: false,
  windowMode: 'tabs',
};

const HEX = /^#[0-9a-f]{6}$/i;

/** Saved display settings, each checked and replaced by its default when it is not valid. */
export function parseDisplay(saved: unknown): DisplayPreferences {
  const value = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  const color = typeof value.accentColor === 'string' ? value.accentColor : '';
  return {
    accentColor: color === 'system' || HEX.test(color) ? color.toLowerCase() : 'system',
    appIcon: APP_ICON_IDS.includes(value.appIcon as AppIconId)
      ? (value.appIcon as AppIconId)
      : DEFAULT_APP_ICON,
    reducePadding: value.reducePadding === true,
    layoutVisible: value.layoutVisible === true,
    windowMode: WINDOW_MODES.includes(value.windowMode as WindowMode)
      ? (value.windowMode as WindowMode)
      : DEFAULT_DISPLAY.windowMode,
  };
}
