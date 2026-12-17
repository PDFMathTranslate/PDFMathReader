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
