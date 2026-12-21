import { LayoutAnimation, reduceMotion, signal, Storage, type MotionOptions, untracked } from 'nsh';
import { sidebarVisible } from '../session';
import { preferences } from '../settings/preferences';

/** Whether transitions settle at once: the system asks for less motion, or Settings ›
 * Performance › Reduce motion is on (Electron's `reduceMotion`). */
export function reducedMotion(): boolean {
  return reduceMotion() || preferences().reduceMotion;
}

/** The Electron app's `--motion-duration` and `--motion-ease` (`layered/base.css`): what its
 * toolbar buttons, floating tools and title use. */
export const MOTION_MS = 160;
export const MOTION_CURVE: [number, number, number, number] = [0.2, 0.75, 0.25, 1];
export const MOTION_EASE = `cubic-bezier(${MOTION_CURVE.join(', ')})` as const;

/** Electron's sidebar show and hide (`.sidebar-motion-*`): 200 ms on the motion curve, sliding in
 * from 12 points to the left. */
export const SIDEBAR_MS = 200;
export const SIDEBAR_SHIFT = 12;

/** Electron's document motion (`document-motion.mjs`): opening takes 360 ms, closing 300 ms. */
export const DOCUMENT_OPEN_MS = 360;
export const DOCUMENT_CLOSE_MS = 300;
export const DOCUMENT_CURVE: [number, number, number, number] = [0.22, 0.75, 0.2, 1];

/** The reader scene's frozen-surface transition. NSH renders this natively, so an interrupted
 * scene keeps its current opacity and scale instead of leaving a detached capture alive. The
 * motion runtime resolves this at once when reduced motion is enabled. */
export function documentSceneMotion(opening: boolean): MotionOptions {
  if (opening) {
    return {
      initial: { opacity: 0, scale: 0.97 },
      enter: {
        duration: slow(DOCUMENT_OPEN_MS),
        keyframes: {
          opacity: [{ value: 0, easing: DOCUMENT_CURVE }, 1],
          scale: [{ value: 0.97, easing: DOCUMENT_CURVE }, 1],
        },
      },
    };
  }
  return {
    initial: { opacity: 0 },
    enter: {
      duration: slow(DOCUMENT_CLOSE_MS),
      keyframes: { opacity: [{ value: 0, easing: 'easeInOut' }, 1] },
    },
  };
}

/** Electron's tab bar (`WindowTabBar.vue`): it fades in over 200 ms, tabs change colour over
 * 140 ms and move over 180 ms, a tab's close button fades over 120 ms. */
export const TAB_BAR_MS = 200;
export const TAB_COLOR_MS = 140;
export const TAB_MOVE_MS = 180;
export const TAB_CLOSE_MS = 120;
export const TAB_CURVE: [number, number, number, number] = [0.2, 0.8, 0.2, 1];
export const TAB_EASE = `cubic-bezier(${TAB_CURVE.join(', ')})` as const;

/** How much slower the chrome moves than Electron: 1, unless a GUI test stores a factor under
 * `debug:motionScale` so that its screenshots, which wait at most 2 s for animations to end, catch
 * a motion midway. */
const motionScale = signal(1);
void Storage.getItem('debug:motionScale').then((saved) => {
  const factor = Number(saved);
  if (saved && Number.isFinite(factor) && factor > 0) motionScale.set(factor);
});

/** A motion's duration in milliseconds, at the debug scale. Motions settle at once on their own
 * when the user asks for less motion. */
export function slow(duration: number): number {
  return duration * motionScale();
}

/** A transition's duration, none when the user asks for less motion, as Electron's
 * `prefers-reduced-motion` rules do. Read inside JSX, it follows the setting live. */
export function ms(duration: number): number {
  return reducedMotion() ? 0 : slow(duration);
}

/** How the next sidebar to appear comes in: by ⌘B (`toggle`), with a document the tab opens
 * (`document`), or at once (a tab switch). */
export type SidebarEntrance = 'toggle' | 'document' | null;
let sidebarEntrance: SidebarEntrance = null;

export function announceSidebarEntrance(entrance: SidebarEntrance): void {
  sidebarEntrance = entrance;
}

/** The entrance announced for the sidebar being made, once. */
export function takeSidebarEntrance(): SidebarEntrance {
  const entrance = sidebarEntrance;
  sidebarEntrance = null;
  return entrance;
}

/** Shows or hides the sidebar (⌘B) as Electron does: the page area widens or narrows over
 * 200 ms while the sidebar fades and slides. */
export function toggleSidebar(): void {
  const showing = !untracked(sidebarVisible);
  if (!untracked(reducedMotion)) {
    const phase = { type: 'bezier', bezier: MOTION_CURVE, property: 'opacity' } as const;
    LayoutAnimation.configureNext({ duration: slow(SIDEBAR_MS), update: phase, delete: phase });
    if (showing) announceSidebarEntrance('toggle');
  }
  sidebarVisible.set(showing);
}

/** Runs a change to the tabs (a new, closed or reopened tab) so the tabs left glide to their new
 * widths and the one added or removed fades, on the tab bar's 180 ms curve. */
export function changeTabs(change: () => void): void {
  if (!untracked(reducedMotion)) {
    const phase = { type: 'bezier', bezier: TAB_CURVE, property: 'opacity' } as const;
    LayoutAnimation.configureNext({
      duration: slow(TAB_MOVE_MS),
      create: phase,
      update: phase,
      delete: phase,
    });
  }
  change();
}
