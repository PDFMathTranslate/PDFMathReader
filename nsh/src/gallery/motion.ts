import { colorScheme, untracked } from 'nsh';
import { slow } from '../shell/motion';

/** The page gallery's motion and colours, as the Electron app's `page-gallery-motion.mjs` and
 * the `--page-gallery-*` variables of `PageGallery.vue`. */

/** `GALLERY_EASE`, `cubic-bezier(0.2, 0.85, 0.25, 1)`: quick out of the gate, a long settle. */
export const GALLERY_BEZIER: [number, number, number, number] = [0.2, 0.85, 0.25, 1];
export const GALLERY_EASE = 'cubic-bezier(0.2, 0.85, 0.25, 1)';

const BASE_DURATION = {
  /** The gallery fades in as it opens. */
  open: 240,
  /** Tiles ripple in, nearer ones first, each held at most `rippleDelay`. */
  ripple: 320,
  rippleStep: 28,
  rippleDelay: 220,
  /** Moved pages slide from where they were. */
  settle: 380,
  /** Pasted and duplicated pages grow in place; copies of pages already shown wait `repeat`. */
  appear: 320,
  repeat: 90,
  /** Deleted pages shrink away. */
  vanish: 220,
  /** Copied pages dip. */
  copy: 240,
  /** The insertion caret glides between gaps. */
  caret: 120,
  /** The selection ring; the page number's fill. */
  ring: 220,
  label: 160,
  /** A lifted page dims under the drag. */
  lifted: 160,
  /** A page flies between the reader and its tile. */
  flight: 460,
  /** Leaving for the reader: tiles ripple away, the backdrop fades after `fadeDelay`. */
  leave: 260,
  fade: 300,
  fadeDelay: 120,
} as const;

/** Electron's durations, in milliseconds, at the chrome's debug scale (`debug:motionScale` in
 * storage, `shell/motion.ts`), so GUI tests catch the gallery's motion midway. */
export const DURATION = Object.fromEntries(Object.keys(BASE_DURATION).map((key) => [key, 0])) as {
  readonly [K in keyof typeof BASE_DURATION]: number;
};
for (const key of Object.keys(BASE_DURATION) as (keyof typeof BASE_DURATION)[])
  Object.defineProperty(DURATION, key, {
    get: () => untracked(() => slow(BASE_DURATION[key])),
    enumerable: true,
  });

const dark = () => colorScheme() === 'dark';

/** Colours that follow the appearance; read inside JSX or a computed value. */
export const galleryColors = {
  /** AppKit-style paper: hairline edge, tight contact shadow, soft ambient falloff. */
  get shadow() {
    return dark()
      ? '0 0 0 0.5px rgba(255,255,255,0.1), 0 0.5px 1px rgba(0,0,0,0.4), 0 1px 3px rgba(0,0,0,0.35), 0 4px 12px rgba(0,0,0,0.3)'
      : '0 0 0 0.5px rgba(0,0,0,0.1), 0 0.5px 1px rgba(0,0,0,0.12), 0 2px 5px rgba(0,0,0,0.1), 0 6px 16px rgba(0,0,0,0.08)';
  },
  get liftedShadow() {
    return dark()
      ? '0 0 0 0.5px rgba(255,255,255,0.1), 0 1px 2px rgba(0,0,0,0.4), 0 4px 10px rgba(0,0,0,0.4), 0 16px 38px rgba(0,0,0,0.5)'
      : '0 0 0 0.5px rgba(0,0,0,0.12), 0 1px 2px rgba(0,0,0,0.08), 0 4px 10px rgba(0,0,0,0.1), 0 14px 34px rgba(0,0,0,0.16)';
  },
  /** The page number, `--text` at 82 %. */
  get number() {
    return dark() ? 'rgba(241,241,243,0.82)' : 'rgba(29,29,31,0.82)';
  },
  /** `--accent-soft`, the accent at 12 %: the caret's halo. */
  get accentSoft() {
    return dark() ? 'rgba(10,132,255,0.12)' : 'rgba(0,122,255,0.12)';
  },
  /** Paper stays white in both appearances, as in Electron. */
  paper: '#ffffff',
  /** Text on the accent: the selected page number, the drag count. */
  onAccent: '#ffffff',
  /** The status pill. */
  get statusFill() {
    return dark() ? 'rgba(58,58,60,0.92)' : 'rgba(29,29,31,0.78)';
  },
  get statusText() {
    return dark() ? '#f1f1f3' : '#ffffff';
  },
};
