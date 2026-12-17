import { signal, untracked } from 'nsh';
import { reducedMotion, slow } from '../shell/motion';

/** Electron's digital refocus (`digital-refocus.mjs`), which shows a kernel block's other side
 * when comparison mode flips it: the region comes into focus over 520 ms on
 * `cubic-bezier(.22,.75,.2,1)`, from `blur(7px) contrast(1.12)` at 45% opacity, through
 * `blur(3px) contrast(1.06)` at 85% at 40%, to sharp. Nothing moves with reduced motion. */
export const REFOCUS_MS = 520;
const REFOCUS_CURVE: [number, number, number, number] = [0.22, 0.75, 0.2, 1];
const FRAMES = [
  { offset: 0, blur: 7, contrast: 1.12, opacity: 0.45 },
  { offset: 0.4, blur: 3, contrast: 1.06, opacity: 0.85 },
  { offset: 1, blur: 0, contrast: 1, opacity: 1 },
];

/** `cubic-bezier(x1, y1, x2, y2)` at `t`, as CSS solves it. */
function cubicBezier([x1, y1, x2, y2]: [number, number, number, number], t: number): number {
  const at = (a: number, b: number, s: number) =>
    3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let low = 0;
  let high = 1;
  let s = t;
  for (let step = 0; step < 24; step++) {
    s = (low + high) / 2;
    if (at(x1, x2, s) < t) low = s;
    else high = s;
  }
  return at(y1, y2, s);
}

function frameAt(progress: number) {
  const eased = cubicBezier(REFOCUS_CURVE, Math.min(1, Math.max(0, progress)));
  const next = FRAMES.findIndex((frame) => frame.offset >= eased);
  if (next <= 0) return FRAMES[Math.max(0, next)];
  const from = FRAMES[next - 1];
  const to = FRAMES[next];
  const share = (eased - from.offset) / (to.offset - from.offset);
  const mix = (a: number, b: number) => a + (b - a) * share;
  return {
    offset: eased,
    blur: mix(from.blur, to.blur),
    contrast: mix(from.contrast, to.contrast),
    opacity: mix(from.opacity, to.opacity),
  };
}

/** A refocus to play on a region: `style()` is its filter and opacity (none at rest), `play()`
 * starts it again, `active()` is true while it runs. */
export function createRefocus() {
  const progress = signal<number | null>(null);
  let frame = 0;
  let start = 0;
  const step = (now: number) => {
    if (start < 0) start = now;
    const duration = slow(REFOCUS_MS);
    const share = duration > 0 ? (now - start) / duration : 1;
    if (share >= 1) {
      progress.set(null);
      frame = 0;
      return;
    }
    progress.set(share);
    frame = requestAnimationFrame(step);
  };
  return {
    active: () => progress() !== null,
    style: (): { filter?: string; opacity?: number } => {
      const share = progress();
      if (share === null) return {};
      const at = frameAt(share);
      return {
        filter: `blur(${at.blur.toFixed(2)}px) contrast(${at.contrast.toFixed(3)})`,
        opacity: at.opacity,
      };
    },
    play: () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (untracked(reducedMotion)) {
        progress.set(null);
        return;
      }
      start = -1;
      progress.set(0);
      frame = requestAnimationFrame(step);
    },
    stop: () => {
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      progress.set(null);
    },
  };
}
