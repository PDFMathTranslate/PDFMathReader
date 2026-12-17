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
      configurable: true,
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

let accentSource: () => string | null = () => null;

/** Settings › Appearance › Accent colour (`src/aids/display.ts`): `source` gives the chosen
 * accent as `#rrggbb`, or `null` for the light or dark blue above. `colors.accent` and the
 * glass's pressed tint read it, so everything drawn in the accent follows it live. */
export function setAccentSource(source: () => string | null): void {
  accentSource = source;
}

function accentRgba(alpha: number): string | null {
  const hex = /^#([0-9a-f]{6})$/i.exec(accentSource() ?? '')?.[1];
  if (!hex) return null;
  const [red, green, blue] = [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  return `rgba(${red},${green},${blue},${alpha})`;
}

{
  const base = Object.getOwnPropertyDescriptor(colors, 'accent')!.get!;
  Object.defineProperty(colors, 'accent', {
    enumerable: true,
    get: () => accentSource() ?? base(),
  });
}

/** The accent at `alpha` (Electron's `color-mix(in srgb, var(--accent) …%, transparent)`). */
export function accentAlpha(alpha: number): string {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(colors.accent.slice(at, at + 2), 16));
  return `rgba(${red},${green},${blue},${alpha})`;
}

/** The Electron app's `--chrome*` fills, light and dark; `gallery` is its opaque `--reader`. */
export const fills = adaptive(
  {
    toolbar: 'rgba(247,247,249,0.64)',
    sidebar: 'rgba(237,236,235,0.72)',
    pageArea: 'rgba(252,252,252,0.72)',
    gallery: '#fcfcfc',
    island: 'rgba(247,247,249,0.78)',
    selectedThumbnail: 'rgba(174,171,168,0.42)',
  },
  {
    toolbar: 'rgba(35,35,38,0.78)',
    sidebar: 'rgba(40,40,43,0.8)',
    pageArea: 'rgba(30,30,33,0.75)',
    gallery: '#222225',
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

/** The Electron app's Liquid Glass chrome (`liquid-glass.css`, `liquid-glass-details.css`,
 * `progressive-titlebar.css`), light and dark: the `--reader-glass-*` material of the floating
 * capsules and error banner, the toolbar's control lenses, the sidebar switch and the progressive
 * titlebar's tint, and the fills behind the content under it (`TitlebarWash`). */
export const glass = adaptive(
  {
    fill: 'rgba(250,250,252,0.72)',
    rim: 'rgba(255,255,255,0.78)',
    shadow: '0 4px 18px rgba(0,0,0,0.09)',
    bannerShadow: '0 6px 22px rgba(0,0,0,0.13)',
    lens: 'linear-gradient(180deg, rgba(255,255,255,0.62), rgba(255,255,255,0.18))',
    lensEdge: 'rgba(128,128,128,0.17)',
    lensShadow: 'inset 0 1px 0 rgba(255,255,255,0.9), 0 1px 3px rgba(0,0,0,0.04)',
    lensHover: 'rgba(255,255,255,0.36)',
    pressed: 'rgba(0,122,255,0.18)',
    switchFill: 'rgba(255,255,255,0.28)',
    switchEdge: 'rgba(255,255,255,0.66)',
    switchShadow:
      'inset 0 0 0 1px rgba(255,255,255,0.46), inset 0 1px 0 rgba(255,255,255,0.72), 0 2px 10px rgba(0,0,0,0.08)',
    switchThumb: 'rgba(255,255,255,0.62)',
    switchThumbShadow:
      'inset 0 0 0 1px rgba(255,255,255,0.6), inset 0 1px 0 rgba(255,255,255,0.86), 0 1px 3px rgba(0,0,0,0.12)',
    titlebarTint:
      'linear-gradient(to bottom, rgba(250,250,252,0.48), rgba(250,250,252,0.18) 60%, rgba(250,250,252,0))',
    pageWash:
      'linear-gradient(to bottom, rgba(252,252,252,1) 0%, rgba(252,252,252,1) 74%, rgba(252,252,252,0.87) 78%, rgba(252,252,252,0.67) 83%, rgba(252,252,252,0.55) 87%, rgba(252,252,252,0.3) 91%, rgba(252,252,252,0.1) 96%, rgba(252,252,252,0) 100%)',
    sidebarWash:
      'linear-gradient(to bottom, rgba(252,252,252,0.94) 0%, rgba(252,252,252,0.94) 48%, rgba(252,252,252,0.79) 54%, rgba(252,252,252,0.56) 63%, rgba(252,252,252,0.38) 70%, rgba(252,252,252,0.29) 74%, rgba(252,252,252,0.17) 78%, rgba(252,252,252,0.09) 83%, rgba(252,252,252,0) 91%)',
  },
  {
    fill: 'rgba(38,38,42,0.82)',
    rim: 'rgba(255,255,255,0.18)',
    shadow: '0 4px 18px rgba(0,0,0,0.09)',
    bannerShadow: '0 6px 22px rgba(0,0,0,0.13)',
    lens: 'linear-gradient(180deg, rgba(255,255,255,0.12), rgba(255,255,255,0.04))',
    lensEdge: 'rgba(255,255,255,0.18)',
    lensShadow: 'inset 0 1px 0 rgba(255,255,255,0.2), 0 1px 3px rgba(0,0,0,0.12)',
    lensHover: 'rgba(255,255,255,0.36)',
    pressed: 'rgba(10,132,255,0.18)',
    switchFill: 'rgba(255,255,255,0.11)',
    switchEdge: 'rgba(255,255,255,0.22)',
    switchShadow:
      'inset 0 0 0 1px rgba(255,255,255,0.15), inset 0 1px 0 rgba(255,255,255,0.25), 0 2px 10px rgba(0,0,0,0.28)',
    switchThumb: 'rgba(255,255,255,0.2)',
    switchThumbShadow:
      'inset 0 0 0 1px rgba(255,255,255,0.2), inset 0 1px 0 rgba(255,255,255,0.34), 0 1px 3px rgba(0,0,0,0.24)',
    titlebarTint:
      'linear-gradient(to bottom, rgba(28,28,32,0.48), rgba(28,28,32,0.18) 60%, rgba(28,28,32,0))',
    pageWash:
      'linear-gradient(to bottom, rgba(30,30,33,1) 0%, rgba(30,30,33,1) 74%, rgba(30,30,33,0.87) 78%, rgba(30,30,33,0.67) 83%, rgba(30,30,33,0.55) 87%, rgba(30,30,33,0.3) 91%, rgba(30,30,33,0.1) 96%, rgba(30,30,33,0) 100%)',
    sidebarWash:
      'linear-gradient(to bottom, rgba(28,28,32,0.94) 0%, rgba(28,28,32,0.94) 48%, rgba(28,28,32,0.79) 54%, rgba(28,28,32,0.56) 63%, rgba(28,28,32,0.38) 70%, rgba(28,28,32,0.29) 74%, rgba(28,28,32,0.17) 78%, rgba(28,28,32,0.09) 83%, rgba(28,28,32,0) 91%)',
  },
);

{
  const base = Object.getOwnPropertyDescriptor(glass, 'pressed')!.get!;
  Object.defineProperty(glass, 'pressed', {
    enumerable: true,
    get: () => accentRgba(0.18) ?? base(),
  });
}

/** The Electron app's overlay materials, light and dark: the annotation palette and comment
 * popovers (`--annotation-*` in `ReadingAnnotations.vue` and `liquid-glass-details.css`), the
 * glass context menu (`glass-context-menu.css`) and the popovers' shadow
 * (`liquid-glass-popovers.css`). Fills are the CSS ones; on macOS 26 they tint real glass. */
export const overlayGlass = adaptive(
  {
    surface: 'rgba(255,255,255,0.54)',
    surfaceRim: 'rgba(255,255,255,0.7)',
    innerEdge: 'rgba(255,255,255,0.82)',
    surfaceShadow: '0 7px 20px rgba(0,0,0,0.12), 0 1px 3px rgba(0,0,0,0.07)',
    popoverShadow: '0 7px 24px rgba(0,0,0,0.13)',
    menuShadow: '0 10px 30px rgba(0,0,0,0.18)',
    text: '#1d1d1f',
    secondary: 'rgba(29,29,31,0.68)',
    hover: 'rgba(0,0,0,0.075)',
    divider: 'rgba(0,0,0,0.14)',
    field: 'rgba(255,255,255,0.42)',
    fieldBorder: 'rgba(0,0,0,0.14)',
  },
  {
    surface: 'rgba(45,45,48,0.72)',
    surfaceRim: 'rgba(255,255,255,0.2)',
    innerEdge: 'rgba(255,255,255,0.24)',
    surfaceShadow: '0 8px 22px rgba(0,0,0,0.28), 0 2px 5px rgba(0,0,0,0.18)',
    popoverShadow: '0 8px 26px rgba(0,0,0,0.28)',
    menuShadow: '0 10px 30px rgba(0,0,0,0.18)',
    text: 'rgba(255,255,255,0.94)',
    secondary: 'rgba(255,255,255,0.68)',
    hover: 'rgba(255,255,255,0.1)',
    divider: 'rgba(255,255,255,0.16)',
    field: 'rgba(0,0,0,0.18)',
    fieldBorder: 'rgba(255,255,255,0.16)',
  },
);

/** The Electron app's solid fallbacks for its glass, light and dark, used while `liquidGlass()`
 * (`settings/preferences.ts`) is off: `[data-reduce-transparency='true']` in `controls.css` (the
 * chrome's `#fcfcfc` / `#28282b`, the sidebar's `#edeceb`) and the solid material of
 * `liquid-glass-details.css` and `liquid-glass-popovers.css` (`--chrome-solid`, an edge of
 * `--text` at 28–34 %). */
export const solid = adaptive(
  {
    chrome: '#fcfcfc',
    sidebar: '#edeceb',
    surface: '#f7f7f9',
    palette: '#f5f5f7',
    border: 'rgba(29,29,31,0.28)',
    innerEdge: 'rgba(29,29,31,0.2)',
    shadow: '0 6px 20px rgba(0,0,0,0.12)',
  },
  {
    chrome: '#28282b',
    sidebar: '#28282b',
    surface: '#2c2c2e',
    palette: '#2c2c2e',
    border: 'rgba(241,241,243,0.34)',
    innerEdge: 'rgba(241,241,243,0.2)',
    shadow: '0 6px 20px rgba(0,0,0,0.32)',
  },
);

let opaqueSource: () => boolean = () => false;

/** Sets whether the window's surfaces are opaque (Reduce transparency): `fills.toolbar`,
 * `fills.sidebar` and `fills.pageArea` then give Electron's `[data-reduce-transparency='true']`
 * colours (`solid`) in place of the translucent ones over the window's material. */
export function setOpaqueSource(source: () => boolean): void {
  opaqueSource = source;
}

for (const [fill, opaque] of [
  ['toolbar', 'chrome'],
  ['sidebar', 'sidebar'],
  ['pageArea', 'chrome'],
] as const) {
  const base = Object.getOwnPropertyDescriptor(fills, fill)!.get!;
  Object.defineProperty(fills, fill, {
    enumerable: true,
    get: () => (opaqueSource() ? solid[opaque] : base()),
  });
}
