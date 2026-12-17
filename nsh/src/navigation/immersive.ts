import { effect, signal, untracked } from 'nsh';
import { currentDocument, readingDirection, searchOpen, settingsOpen } from '../session';
import { preferences } from '../settings/preferences';

/** How far the pages must move down to hide the header (up to bring it back), as Electron's
 * `immersive-header.mjs`. Electron counts a scroll as the user's within 1.5 s of a wheel, a
 * pointer press or a scrolling key; NSH lets the page list take the wheel itself, so here every
 * scroll counts but those the reader makes (`noteProgrammaticScroll`). */
const HIDE_AFTER = 18;
const SHOW_AFTER = -6;
/** Moves the reader makes itself (a page jump, a link, a restored view) are not the user's. */
const PROGRAMMATIC_MS = 400;
/** The pointer this near the window's top brings the header back. */
const TOP_EDGE = 12;

const hidden = signal(false);
let travel = 0;
let lastPosition: number | null = null;
let quietUntil = 0;

/** Whether the toolbar (and the window's controls) should be hidden: Electron's
 * `immersiveHeaderHidden`, true only with Auto-hide header on while the user scrolls the pages
 * down. The shell hides the toolbar while it is true. */
export const immersiveHeaderHidden = () => hidden() && preferences().autoHideHeader;

/** Brings the header back and forgets the scroll that was hiding it. */
export function revealHeader(): void {
  travel = 0;
  hidden.set(false);
}

/** The reader is about to move the pages itself; the scroll it makes neither hides nor shows the
 * header. */
export function noteProgrammaticScroll(): void {
  quietUntil = Date.now() + PROGRAMMATIC_MS;
  travel = 0;
}

/** The pages scrolled to `position` along the reading direction (Electron's `immersiveScroll`):
 * at the very start the header shows; scrolling 18 points on (the user's own, with Auto-hide
 * header on and no search or settings open) hides it, 6 points back shows it. */
export function noteUserScroll(position: number): void {
  const delta = lastPosition === null ? 0 : position - lastPosition;
  lastPosition = position;
  if (!untracked(preferences).autoHideHeader) {
    if (untracked(hidden)) revealHeader();
    return;
  }
  const now = Date.now();
  if (
    !untracked(currentDocument) ||
    untracked(searchOpen) ||
    untracked(settingsOpen) ||
    now < quietUntil
  ) {
    travel = 0;
    return;
  }
  if (position <= 2) {
    revealHeader();
    return;
  }
  if (Math.abs(delta) < 0.5) return;
  travel = Math.sign(delta) === Math.sign(travel) ? travel + delta : delta;
  if (travel >= HIDE_AFTER) {
    hidden.set(true);
    travel = 0;
  } else if (travel <= SHOW_AFTER) revealHeader();
}

/** The pointer moved to `y` points from the window's top: at the top edge the header comes back
 * (Electron's `immersivePointer`). */
export function notePointer(y: number): void {
  if (y <= TOP_EDGE && untracked(hidden)) revealHeader();
}

/** Brings the header back whenever the document, the layout direction, the search, the settings
 * or Auto-hide header change, as Electron's watchers do, forgetting where the pages were. Call it
 * in the reader's component, which owns the watch. */
export function watchImmersiveHeader(): void {
  effect(() => {
    currentDocument();
    readingDirection();
    searchOpen();
    settingsOpen();
    preferences().autoHideHeader;
    untracked(() => {
      revealHeader();
      lastPosition = null;
    });
  });
}
