import { untracked } from 'nsh';
import type { PageSize } from 'pdf-native';
import { editDocument, type SourcePage } from '../gallery/edits';
import { activeTab, currentPage, notice } from '../session';
import { menuText } from './menu-strings';
import { showToast } from './Toast';

let queue: Promise<void> = Promise.resolve();

/** Runs page commands one after another. An edit shows its new document before it finishes, so
 * a command given meanwhile would otherwise be refused as busy, or edit the version it read
 * before the previous edit replaced it. Each command reads the tab's document when it starts. */
function serially(command: () => Promise<void>): Promise<void> {
  queue = queue.then(command, command);
  return queue;
}

/** Edit › Rotate Current Page, as Electron's `page-edit:rotate`: the page shown turns a quarter
 * turn clockwise in a new version of the document, which undo in the page gallery takes back;
 * its annotations turn with it. */
export function rotateCurrentPage(): Promise<void> {
  return serially(rotate);
}

async function rotate(): Promise<void> {
  const tab = untracked(activeTab);
  const doc = untracked(tab.document);
  if (!doc) return;
  const current = Math.min(untracked(currentPage), doc.pages.length - 1);
  const pages: SourcePage[] = doc.pages.map((size, page) => ({
    doc: doc.id,
    page,
    turns: page === current ? 1 : 0,
    size,
  }));
  try {
    const outcome = await editDocument(tab, doc, pages, [current], [current]);
    if (outcome) showToast(menuText('pageChangesSaved'));
  } catch (error) {
    notice.set(error instanceof Error ? error.message : String(error));
  }
}

/** The size most pages share along `key`, rounded to a tenth of a point as Electron's
 * `selectModal` counts them; the first page's on a tie. */
export function modalSize(sizes: readonly PageSize[], key: 'width' | 'height'): number | null {
  const bucket = (value: number) => Math.round((value + Number.EPSILON) * 10) / 10;
  const counts = new Map<number, number>();
  for (const size of sizes) counts.set(bucket(size[key]), (counts.get(bucket(size[key])) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = 0;
  for (const size of sizes) {
    const count = counts.get(bucket(size[key]))!;
    if (count > bestCount) {
      best = size[key];
      bestCount = count;
    }
  }
  return best;
}

/** Edit › Align Page Widths (`width`) or Align Page Heights (`height`), as Electron's
 * `page-edit:align-width` / `align-height`: every page is scaled so that its width (or height)
 * is the one most pages have, in a new version of the document; annotations scale with their
 * pages. A document whose pages already agree is left as it is. */
export function alignPages(key: 'width' | 'height'): Promise<void> {
  return serially(() => align(key));
}

async function align(key: 'width' | 'height'): Promise<void> {
  const tab = untracked(activeTab);
  const doc = untracked(tab.document);
  if (!doc) return;
  const target = modalSize(doc.pages, key);
  if (target === null) return;
  const pages: SourcePage[] = doc.pages.map((size, page) => ({
    doc: doc.id,
    page,
    turns: 0,
    scale: target / size[key],
    size,
  }));
  if (pages.every((page) => Math.abs(page.scale! - 1) <= 1e-9)) return;
  const current = Math.min(untracked(currentPage), doc.pages.length - 1);
  try {
    const outcome = await editDocument(tab, doc, pages, [current], [current]);
    if (outcome) showToast(menuText('pageChangesSaved'));
  } catch (error) {
    notice.set(error instanceof Error ? error.message : String(error));
  }
}
