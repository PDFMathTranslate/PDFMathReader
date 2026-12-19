import { computed, signal, type Signal, untracked } from 'nsh';
import {
  activeTab,
  goToPage,
  pageScale,
  readingView,
  type ReadingView,
  revealPoint,
  showReadingView,
  type Tab,
  zoom,
  zoomTo,
} from '../session';
import { pagesPerRow } from '../reader/mode';

/** A jump the reader can be taken back from: where the reader was (`origin`) and the page it went
 * to (`target`). */
export interface HistoryEntry {
  origin: ReadingView;
  target: number;
}

interface TabHistory {
  back: Signal<HistoryEntry[]>;
  forward: Signal<HistoryEntry[]>;
  /** Whether the latest jump still offers its return, as Electron's `referenceReturn`. */
  returnable: Signal<boolean>;
}

const HISTORY_LIMIT = 50;
const histories = new WeakMap<Tab, TabHistory>();

function historyOf(tab: Tab): TabHistory {
  let history = histories.get(tab);
  if (!history) {
    history = {
      back: signal<HistoryEntry[]>([]),
      forward: signal<HistoryEntry[]>([]),
      returnable: signal(false),
    };
    histories.set(tab, history);
  }
  return history;
}

/** The active tab's latest jump while its return is offered: Electron shows "Return to page N"
 * and takes ⌘⌫ until the page the jump went to leaves the view. */
export const referenceReturn = computed<HistoryEntry | null>(() => {
  const history = historyOf(activeTab());
  const last = history.back().at(-1);
  return last && history.returnable() ? last : null;
});

export const canGoBack = computed(() => historyOf(activeTab()).back().length > 0);
export const canGoForward = computed(() => historyOf(activeTab()).forward().length > 0);

/** Takes the return away once the reader shows neither the jump's page nor its row's neighbours,
 * as Electron does when the target page scrolls out of view. Call it as the current page changes. */
export function noteCurrentPage(page: number): void {
  const history = historyOf(untracked(activeTab));
  const last = untracked(history.back).at(-1);
  if (!last || !untracked(history.returnable)) return;
  const count = untracked(pagesPerRow);
  const rowAway = Math.abs(Math.floor(page / count) - Math.floor(last.target / count));
  if (rowAway > 1) history.returnable.set(false);
}

/** Records the jump to page `target` about to happen from where the active tab is read now, as
 * Electron's `followReference` and `navigateFromSidebar` keep their origin; a new jump drops the
 * forward history. Returns `false` without a document. */
export function recordJump(target: number): boolean {
  const origin = readingView();
  if (!origin) return false;
  const history = historyOf(untracked(activeTab));
  history.back.update((entries) => [...entries, { origin, target }].slice(-HISTORY_LIMIT));
  history.forward.set([]);
  history.returnable.set(true);
  return true;
}

/** Electron's search `navigation.record`: while a search is open, the return goes back to where
 * the reader was when the search opened (`origin`), whichever match it shows now (on page
 * `target`). The first match recorded becomes a history entry; later ones only move its target. */
export function recordSearchReturn(origin: ReadingView, target: number): void {
  const history = historyOf(untracked(activeTab));
  const entries = untracked(history.back);
  const last = entries.at(-1);
  if (last && last.origin === origin)
    history.back.set([...entries.slice(0, -1), { origin, target }]);
  else {
    history.back.set([...entries, { origin, target }].slice(-HISTORY_LIMIT));
    history.forward.set([]);
  }
  history.returnable.set(true);
}

/** Takes the active tab's offered return away without moving, as following a quick link does
 * (Electron sets `referenceReturn` to null). */
export function dropReturn(): void {
  historyOf(untracked(activeTab)).returnable.set(false);
}

/** Runs `jump` (a link followed, a sidebar entry, a search result) as a jump the reader can be
 * taken back from (⌘⌫ and the "Return to page N" capsule) once it has moved to page `target`. */
export function jumpWithReturn(target: number, jump: () => void): void {
  if (!recordJump(target)) return;
  jump();
}

/** Electron's `navigateFromSidebar`: the top of page `target`, with the way back offered. */
export function goToPageFromSidebar(target: number): void {
  jumpWithReturn(target, () => goToPage(target));
}

/** Electron's `returnFromReference` (⌘⌫ and the capsule): back to where the latest jump left. */
export function returnFromReference(): void {
  if (untracked(referenceReturn)) goBack();
}

/** Back to where the latest jump came from, the place left behind becoming the forward history. */
export function goBack(): void {
  const history = historyOf(untracked(activeTab));
  const entries = untracked(history.back);
  const last = entries.at(-1);
  const here = readingView();
  if (!last || !here) return;
  history.back.set(entries.slice(0, -1));
  history.forward.update((forward) => [...forward, { origin: here, target: last.origin.page }]);
  history.returnable.set(false);
  showReadingView(last.origin);
}

/** Forward again to the place `goBack` left. */
export function goForward(): void {
  const history = historyOf(untracked(activeTab));
  const entries = untracked(history.forward);
  const next = entries.at(-1);
  const here = readingView();
  if (!next || !here) return;
  history.forward.set(entries.slice(0, -1));
  history.back.update((back) =>
    [...back, { origin: here, target: next.origin.page }].slice(-HISTORY_LIMIT),
  );
  history.returnable.set(true);
  showReadingView(next.origin);
}

/** Where a link goes inside the document. */
export interface LinkDestination {
  page: number;
  top?: number | null;
  left?: number | null;
  zoom?: number | null;
}

/** Electron's `followReference`: remembers where the reader was, takes a manual zoom to the zoom
 * the destination asks for (an `XYZ` zoom), and puts the destination's point at the top-left of
 * the page area. */
export function followReference(destination: LinkDestination): void {
  jumpWithReturn(destination.page, () => {
    if (
      untracked(zoom) !== null &&
      destination.zoom &&
      Math.abs(destination.zoom - untracked(pageScale)) > 0.001
    )
      zoomTo(destination.zoom);
    revealPoint(destination.page, destination.top ?? undefined, destination.left ?? undefined);
  });
}
