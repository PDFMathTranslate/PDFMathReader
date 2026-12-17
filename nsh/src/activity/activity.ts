import { computed, effect, lifecycle, signal, untracked } from 'nsh';
import { preferences } from '../settings/preferences';

/** How long the window stays inactive before the page images are let go, as Electron's
 * `resourceReleaseTimer`. */
export const RELEASE_AFTER_MS = 1000;

/** Electron's `activity.foreground`: whether the reader works as in the foreground. With Reduce
 * resource usage on, only while the window is the active one (focused, visible, not minimized:
 * Electron's `windowActive`); with it off, always. Reactive. */
export const foreground = computed(
  () => !preferences().reduceResourceUsage || lifecycle() === 'active',
);

const released = signal(false);

/** Whether the page images are released: a second after the reader left the foreground with
 * Reduce resource usage on (Electron's `resetBitmaps`), until it comes back. Page views draw
 * their paper alone meanwhile, and render again on return. Reactive. */
export const pageImagesReleased = () => released();

/** Electron's `backgroundThrottling` with Reduce rendering frame rate in background on: whether
 * the window is hidden or minimized, so frame loops and timers that only move what nobody sees
 * should wait (a glide finishes at once, a repeating timer skips its turn). Reactive. */
export const backgroundThrottled = computed(
  () => preferences().reduceBackgroundFrameRate && lifecycle() === 'background',
);

let releaseTimer: ReturnType<typeof setTimeout> | undefined;
const leaveListeners = new Set<() => void>();

/** Calls `listener` each time the reader leaves the foreground (Electron's `updateForeground`
 * with `value` false: save the reading position, stop scheduled work). Returns the way to stop. */
export function onLeaveForeground(listener: () => void): () => void {
  leaveListeners.add(listener);
  return () => leaveListeners.delete(listener);
}

let watching = false;

/** Starts following the window's activity, once: leaving the foreground tells the listeners and
 * schedules the release of page images; coming back takes the release back at once. */
export function watchActivity(): void {
  if (watching) return;
  watching = true;
  let last: boolean | undefined;
  effect(() => {
    const value = foreground();
    untracked(() => {
      if (last === value) return;
      last = value;
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
      if (value) {
        released.set(false);
        return;
      }
      for (const listener of leaveListeners) listener();
      releaseTimer = setTimeout(() => {
        releaseTimer = undefined;
        if (!untracked(foreground)) released.set(true);
      }, RELEASE_AFTER_MS);
    });
  });
}
