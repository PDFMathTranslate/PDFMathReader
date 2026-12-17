import { computed, effect, signal, type Signal, Storage, untracked } from 'nsh';
import { Pdf, type PageText } from 'pdf-native';
import { searchFor } from '../search/state';
import { pageTranslation } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import {
  currentDocument,
  goToPage,
  notice,
  type ReadingView,
  readingView,
  searchOpen,
} from '../session';
import { dropReturn, recordSearchReturn, referenceReturn, returnFromReference } from './history';
import { navText } from './strings';

/** A box on a page, in page points from its top-left corner. */
export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One end of a quick link: a page (zero-based), the paragraph box on it when the link was made,
 * and the paragraph's id in the translation layout (`p:` a layout paragraph, `m:` a Fast or
 * Precise kernel's paragraph), when the page had one: Electron's `blockId`, by which the link
 * follows the paragraph as translations lay it out. */
export interface QuickLinkAnchor {
  page: number;
  box: PageBox;
  blockId?: string;
}

/** A paragraph of a page's translation layout, by the id an anchor keeps. */
interface LayoutBlock {
  id: string;
  box: PageBox;
}

/** The paragraphs the translation layout knows on page `page` (reactive): a kernel-translated
 * page's paragraphs, in their translated boxes while translations show (Electron's
 * `quickLinkBox` of a `math` block), else the layout's paragraph boxes; none before the page was
 * laid out. */
export function layoutBlocks(docId: string, page: number): LayoutBlock[] {
  const state = pageTranslation({ docId, index: page });
  if (!state) return [];
  const math = state.math?.paragraphs;
  if (math?.length) {
    const translated = showTranslations();
    return math.map((paragraph) => ({
      id: `m:${paragraph.id}`,
      box: { ...((translated && paragraph.translatedBox) || paragraph.sourceBox) },
    }));
  }
  return state.paragraphs
    .filter((paragraph) => isBox(paragraph))
    .map((paragraph) => ({
      id: `p:${paragraph.id}`,
      box: { x: paragraph.x, y: paragraph.y, width: paragraph.width, height: paragraph.height },
    }));
}

/** Where an anchor's paragraph is now (reactive): its layout paragraph's box while the layout
 * has it, else the box kept when the link was made. */
export function anchorBox(docId: string, anchor: QuickLinkAnchor): PageBox {
  if (!anchor.blockId) return anchor.box;
  return (
    layoutBlocks(docId, anchor.page).find((block) => block.id === anchor.blockId)?.box ?? anchor.box
  );
}

/** Electron's quick link: a two-way link between where the reader was (`origin`) and a search
 * result (`result`), shown as a link button beside each paragraph. */
export interface QuickLink {
  id: string;
  origin: QuickLinkAnchor;
  result: QuickLinkAnchor;
}

/** One end of a quick link as a page shows it. */
export interface QuickLinkButton {
  id: string;
  link: QuickLink;
  side: 'origin' | 'result';
  anchor: QuickLinkAnchor;
}

const STORAGE_PREFIX = 'quick-links:';
const lists = new Map<string, Signal<QuickLink[]>>();

function isBox(value: unknown): value is PageBox {
  const box = value as Record<string, unknown> | null;
  return (
    !!box &&
    typeof box === 'object' &&
    ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(box[key]))
  );
}

function isAnchor(value: unknown): value is QuickLinkAnchor {
  const anchor = value as Record<string, unknown> | null;
  return (
    !!anchor &&
    Number.isInteger(anchor.page) &&
    isBox(anchor.box) &&
    (anchor.blockId === undefined || typeof anchor.blockId === 'string')
  );
}

/** The saved quick links of a document, read from Storage on first use. */
export function quickLinksOf(docId: string): Signal<QuickLink[]> {
  let list = lists.get(docId);
  if (!list) {
    const created = signal<QuickLink[]>([]);
    list = created;
    lists.set(docId, created);
    void Storage.getItem(STORAGE_PREFIX + docId).then((saved) => {
      if (!saved) return;
      try {
        const parsed = JSON.parse(saved) as unknown;
        if (!Array.isArray(parsed)) return;
        const links = parsed.filter(
          (link): link is QuickLink =>
            !!link && typeof link.id === 'string' && isAnchor(link.origin) && isAnchor(link.result),
        );
        created.update((current) => [
          ...links,
          ...current.filter((link) => !links.some((other) => other.id === link.id)),
        ]);
      } catch {
        /* An unreadable list stays empty. */
      }
    });
  }
  return list;
}

/** The ends of `docId`'s quick links that sit on page `page`, as Electron's `quickLinkButtons`. */
export function quickLinkButtons(docId: string, page: number): QuickLinkButton[] {
  return quickLinksOf(docId)().flatMap((link) =>
    (['origin', 'result'] as const)
      .filter((side) => link[side].page === page)
      .map((side) => ({ id: link.id + side, link, side, anchor: link[side] })),
  );
}

/** The paragraphs of a page's text: its lines joined while the next one starts within a line's
 * height below and overlaps it across, each as the box around its lines. */
export function paragraphBoxes(page: PageText): PageBox[] {
  const boxes: PageBox[] = [];
  let current: PageBox | null = null;
  let lineHeight = 0;
  for (const line of page.lines) {
    if (!(line.w > 0 && line.h > 0) || line.end - line.start < 1) continue;
    const joins =
      current &&
      line.y - (current.y + current.height) < Math.max(line.h, lineHeight) * 0.9 &&
      line.y >= current.y &&
      line.x < current.x + current.width &&
      line.x + line.w > current.x;
    if (current && joins) {
      const right = Math.max(current.x + current.width, line.x + line.w);
      const bottom = Math.max(current.y + current.height, line.y + line.h);
      current.x = Math.min(current.x, line.x);
      current.width = right - current.x;
      current.height = bottom - current.y;
    } else {
      current = { x: line.x, y: line.y, width: line.w, height: line.h };
      boxes.push(current);
    }
    lineHeight = line.h;
  }
  return boxes;
}

/** The box nearest to `point` of `boxes`, by the distance from the point to its edges. */
function nearestBox<T extends { box: PageBox }>(
  items: T[],
  point: PageBox | { x: number; y: number },
): T | null {
  let nearest: { item: T; distance: number } | null = null;
  for (const item of items) {
    const { box } = item;
    const distance = Math.hypot(
      Math.max(box.x - point.x, 0, point.x - box.x - box.width),
      Math.max(box.y - point.y, 0, point.y - box.y - box.height),
    );
    if (!nearest || distance < nearest.distance) nearest = { item, distance };
  }
  return nearest?.item ?? null;
}

/** Electron's `quickLinkAnchor`: the paragraph nearest to `point` on page `page` (the matched
 * line's box, or the top-left corner the reader shows). The translation layout's paragraphs come
 * first, and the anchor keeps the paragraph's id; a page not laid out takes the paragraphs its
 * text lines make; with neither, a line-high box at the point. */
export async function quickLinkAnchor(
  docId: string,
  page: number,
  size: { width: number; height: number },
  point: PageBox | { x: number; y: number },
): Promise<QuickLinkAnchor> {
  const block = nearestBox(
    untracked(() => layoutBlocks(docId, page)),
    point,
  );
  if (block) return { page, box: block.box, blockId: block.id };
  let lines: { box: PageBox } | null = null;
  try {
    const boxes = paragraphBoxes(await Pdf.pageText(docId, page));
    lines = nearestBox(
      boxes.map((box) => ({ box })),
      point,
    );
  } catch {
    lines = null;
  }
  const fallback = isBox(point)
    ? point
    : { x: point.x, y: point.y, width: size.width * 0.8, height: 20 };
  return { page, box: lines?.box ?? fallback };
}

let searchOrigin: ReadingView | null = null;

/** Records the open search's way back as Electron's search does: where the reader was when the
 * search opened, returned to from whichever match it shows ("Return to page N", ⌘⌫). Call it in
 * the reader's component, which owns the watch. */
export function watchSearchReturn(): void {
  effect(() => {
    const open = searchOpen();
    currentDocument();
    untracked(() => {
      searchOrigin = open ? readingView() : null;
    });
  });
  effect(() => {
    const doc = currentDocument();
    if (!doc || !searchOpen()) return;
    const search = searchFor(doc.id);
    const hit = search.hits()[search.index()];
    if (!hit) return;
    untracked(() => {
      if (searchOrigin) recordSearchReturn(searchOrigin, hit.page);
    });
  });
}

/** The current search match, while the search is open. */
const currentHit = computed(() => {
  const doc = currentDocument();
  if (!doc || !searchOpen()) return null;
  const search = searchFor(doc.id);
  return search.hits()[search.index()] ?? null;
});

/** Whether the button that links the search result with where the reader came from shows:
 * Electron's `searchOpen && searchHit` beside the return capsule. */
export const canCreateQuickLink = computed(() => !!referenceReturn() && !!currentHit());

const sameAnchor = (a: QuickLinkAnchor, b: QuickLinkAnchor) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Electron's `createQuickReturn`: links the paragraph the reader came from with the current
 * search result's paragraph (both ways), saves the link with the document, closes the search and
 * goes back. */
export async function createQuickLink(): Promise<void> {
  const doc = untracked(currentDocument);
  const entry = untracked(referenceReturn);
  const hit = untracked(currentHit);
  const rect = hit?.rects[0];
  if (!doc || !entry || !hit || !rect) return;
  const size = (page: number) => doc.pages[page] ?? { width: 612, height: 792 };
  const from = size(entry.origin.page);
  const [origin, result] = await Promise.all([
    quickLinkAnchor(doc.id, entry.origin.page, from, {
      x: Math.max(0, entry.origin.offsetX * from.width),
      y: Math.max(0, entry.origin.offsetY * from.height),
    }),
    quickLinkAnchor(doc.id, hit.page, size(hit.page), {
      x: rect.x,
      y: rect.y,
      width: rect.w,
      height: rect.h,
    }),
  ]);
  const list = quickLinksOf(doc.id);
  const before = untracked(list);
  const duplicate = before.some(
    (link) => sameAnchor(link.origin, origin) && sameAnchor(link.result, result),
  );
  if (!duplicate) {
    const link: QuickLink = { id: crypto.randomUUID(), origin, result };
    list.set([...before, link]);
    try {
      await Storage.setItem(STORAGE_PREFIX + doc.id, JSON.stringify(untracked(list)));
    } catch {
      list.update((links) => links.filter((other) => other.id !== link.id));
      notice.set(navText('quickLinkSaveFailed'));
      return;
    }
  }
  searchOpen.set(false);
  returnFromReference();
}

/** Electron's `followQuickLink`: closes the search and shows the other end's paragraph 35% down
 * and 25% across the page area, without offering a return. */
export function followQuickLink(button: QuickLinkButton): void {
  const anchor = button.link[button.side === 'origin' ? 'result' : 'origin'];
  const doc = untracked(currentDocument);
  const box = doc ? untracked(() => anchorBox(doc.id, anchor)) : anchor.box;
  searchOpen.set(false);
  dropReturn();
  goToPage(anchor.page, box.y, box.x);
}
