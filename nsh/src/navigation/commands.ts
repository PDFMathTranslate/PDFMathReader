import { cleanup, effect, keymap, untracked } from 'nsh';
import {
  currentDocument,
  fitHeight,
  fitWidth,
  goToPage,
  jumpToPage,
  stepPage,
  zoomBy,
  ZOOM_STEP,
} from '../session';
import { referenceReturn, returnFromReference } from './history';
import { keys } from '../settings/shortcuts';

export {
  canGoBack,
  canGoForward,
  goBack,
  goForward,
  jumpWithReturn,
  referenceReturn,
  returnFromReference,
} from './history';

/** The Go menu's percentages, Electron's Go to 10% … Go to 100% (⌘⇧1 … ⌘⇧9, ⌘⇧0). */
export const GO_PERCENTS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;

/** The reader's navigation keys, as Electron's shortcut catalog binds them by default. Previous
 * and Next Page, First and Last Page work from the keyboard only (their Go menu items carry no
 * key); the percentages are the Go menu's own shortcuts. */
export const NAVIGATION_KEYS = {
  previousPage: ['pageup', 'shift+up', 'shift+left'],
  nextPage: ['pagedown', 'shift+down', 'shift+right'],
  firstPage: ['mod+up', 'home'],
  lastPage: ['mod+down', 'end'],
  returnFromReference: ['mod+backspace'],
  goToPercent: (percent: (typeof GO_PERCENTS)[number]) => `mod+shift+${(percent / 10) % 10}`,
} as const;

/** Whether a document is open, for the Go menu's items. */
export const canNavigate = () => currentDocument() !== null;

/** Go › Previous Page: the row of pages above, gliding there. */
export function previousPage(): void {
  stepPage(-1);
}

/** Go › Next Page: the row of pages below, gliding there. */
export function nextPage(): void {
  stepPage(1);
}

/** Go › First Page, gliding there. */
export function firstPage(): void {
  jumpToPage(0);
}

/** Go › Last Page, gliding there. */
export function lastPage(): void {
  const doc = untracked(currentDocument);
  if (doc) jumpToPage(doc.pages.length - 1);
}

/** Go › Go to N%: the page N% of the way through, `ceil(pages × N / 100)` counted from 1, at
 * once, as Electron's `percent:` command. */
export function goToPercent(percent: number): void {
  const doc = untracked(currentDocument);
  if (!doc) return;
  const page = Math.max(1, Math.ceil((doc.pages.length * percent) / 100));
  goToPage(page - 1);
}

/** Binds the reader's navigation keys while the page list shows (not in the page gallery, whose
 * arrows select thumbnails), and ⌘⌫ while a jump's return is offered. Keys typed in a text field
 * stay with it. */
export function ReaderKeys() {
  const bind = (keys: readonly string[], run: () => void) =>
    Object.fromEntries(keys.map((key) => [key, run]));
  cleanup(
    keymap.bind(
      {
        ...bind(keys('page-previous'), previousPage),
        ...bind(keys('page-next'), nextPage),
        ...bind(keys('page-first'), firstPage),
        ...bind(keys('page-last'), lastPage),
        ...bind(keys('zoom-in'), () => zoomBy(ZOOM_STEP)),
        ...bind(keys('zoom-out'), () => zoomBy(-ZOOM_STEP)),
        ...bind(keys('fit-width'), fitWidth),
        ...bind(keys('fit-height'), fitHeight),
      },
      { when: 'notEditing' },
    ),
  );
  effect(() => {
    if (!referenceReturn()) return;
    return keymap.bind(NAVIGATION_KEYS.returnFromReference[0], returnFromReference, {
      when: 'notEditing',
    });
  });
  return null;
}
