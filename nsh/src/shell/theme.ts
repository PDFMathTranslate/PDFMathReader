import { colorScheme } from 'nsh';

export const TOOLBAR_HEIGHT = 64;
export const PAGE_GUTTER = 24;
export const SEPARATOR = 'rgba(0,0,0,0.095)';

/** A value for each appearance, read when used: inside JSX and computed
 * values it follows the appearance live (Settings › Appearance, or the
 * system's). */
function adaptive<T extends Record<string, string>>(light: T, dark: T): T {
  const result = {} as T;
  for (const key of Object.keys(light) as (keyof T)[])
    Object.defineProperty(result, key, {
      enumerable: true,
      get: () => (colorScheme() === 'dark' ? dark[key] : light[key]),
    });
  return result;
}

/** The Electron app's `--text*` and accent tokens, light and dark. */
export const colors = adaptive(
  {
    text: '#1d1d1f',
    secondary: '#68686d',
    tertiary: '#8c8c91',
    accent: '#007aff',
    thumbnailLabel: '#454545',
  },
  {
    text: '#f1f1f3',
    secondary: '#b3b3b8',
    tertiary: '#8e8e93',
    accent: '#0a84ff',
    thumbnailLabel: '#c7c7cc',
  },
);

/** The Electron app's `--chrome*` fills, light and dark. */
export const fills = adaptive(
  {
    toolbar: 'rgba(247,247,249,0.64)',
    sidebar: 'rgba(237,236,235,0.72)',
    pageArea: 'rgba(252,252,252,0.72)',
    island: 'rgba(247,247,249,0.78)',
    selectedThumbnail: 'rgba(174,171,168,0.42)',
  },
  {
    toolbar: 'rgba(35,35,38,0.64)',
    sidebar: 'rgba(40,40,43,0.72)',
    pageArea: 'rgba(30,30,32,0.72)',
    island: 'rgba(35,35,38,0.78)',
    selectedThumbnail: 'rgba(255,255,255,0.16)',
  },
);

/** The Electron app's `--chrome-divider`, `-border`, `-raised`, `-hover` and `-pressed`, and its
 * sidebar switch (`--text` at 8% and 6%, the `--chrome` indicator) and the page frame, light and
 * dark. */
export const chrome = adaptive(
  {
    divider: SEPARATOR,
    border: 'rgba(0,0,0,0.13)',
    raised: 'rgba(255,255,255,0.86)',
    hover: 'rgba(0,0,0,0.055)',
    pressed: 'rgba(0,0,0,0.09)',
    switchTrack: 'rgba(29,29,31,0.08)',
    switchEdge: 'rgba(29,29,31,0.06)',
    switchThumb: 'rgba(247,247,249,0.78)',
    pageEdge: 'rgba(0,0,0,0.1)',
  },
  {
    divider: 'rgba(255,255,255,0.12)',
    border: 'rgba(255,255,255,0.18)',
    raised: 'rgba(55,55,58,0.9)',
    hover: 'rgba(255,255,255,0.09)',
    pressed: 'rgba(255,255,255,0.15)',
    switchTrack: 'rgba(241,241,243,0.08)',
    switchEdge: 'rgba(241,241,243,0.06)',
    switchThumb: 'rgba(35,35,38,0.78)',
    pageEdge: 'rgba(255,255,255,0.12)',
  },
);

/** Raised cards (the search bar) and the fields and segments on them, light and dark; their
 * lines and hovers are `chrome`'s. */
export const cards = adaptive(
  {
    card: 'rgba(252,252,252,0.94)',
    cardBorder: 'rgba(0,0,0,0.08)',
    cardShadow: '0 8px 28px rgba(0,0,0,0.16)',
    field: '#ffffff',
    fieldBorder: 'rgba(128,128,128,0.3)',
    segmentTrack: 'rgba(29,29,31,0.07)',
    segment: '#ffffff',
    clearButton: 'rgba(0,0,0,0.22)',
    divider: 'rgba(104,104,109,0.4)',
  },
  {
    card: 'rgba(48,48,51,0.94)',
    cardBorder: 'rgba(255,255,255,0.12)',
    cardShadow: '0 8px 28px rgba(0,0,0,0.45)',
    field: '#232326',
    fieldBorder: 'rgba(255,255,255,0.16)',
    segmentTrack: 'rgba(241,241,243,0.08)',
    segment: 'rgba(255,255,255,0.18)',
    clearButton: 'rgba(255,255,255,0.32)',
    divider: 'rgba(179,179,184,0.4)',
  },
);
