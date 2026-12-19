import { computed, effect, signal, type Signal, Storage, untracked } from 'nsh';
import { Pdf, UserData, type PageText } from 'pdf-native';
import { mergeQuickLinks, parseQuickLinksFile } from '../storage/quick-links-file';
import { recentIdOf } from '../library';
import { carryLineage, firstId, lineageLoaded } from '../document-lineage';
import { searchFor } from '../search/state';
import { pageTranslation } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import { activeEngine } from '../translation/engines';
import { errorMessage } from '../backend';
import { targetLanguage } from '../settings/preferences';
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
import { showToast } from '../shell/Toast';

/** A box on a page, in page points from its top-left corner. */
export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The kernel and target language a Fast or Precise kernel's paragraphs were laid out in:
 * Electron's `translationVersion`, which numbers and sizes those paragraphs itself. */
export interface TranslationVersion {
  engine: string;
  language: string;
}

/** One end of a quick link: a page (zero-based), the paragraph box on it when the link was made,
 * and the paragraph's id in the translation layout, when the page had one: Electron's `blockId`,
 * by which the link follows the paragraph as translations lay it out. A Fast or Precise kernel's
 * paragraph also keeps the kernel and language it was laid out in (`translationVersion`); in
 * another one the link keeps the box it was made with, as Electron's `followQuickLink`. */
export interface QuickLinkAnchor {
  page: number;
  box: PageBox;
  blockId?: string;
  translationVersion?: TranslationVersion;
}

/** The kernel and language paragraphs are laid out in now. */
function currentVersion(): TranslationVersion {
  return { engine: activeEngine(), language: targetLanguage() };
}

/** A paragraph of a page's translation layout, by the id an anchor keeps. */
interface LayoutBlock {
  id: string;
  box: PageBox;
  /** A Fast or Precise kernel's paragraph. */
  math: boolean;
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
      id: String(paragraph.id),
      box: { ...((translated && paragraph.translatedBox) || paragraph.sourceBox) },
      math: true,
    }));
  }
  return state.paragraphs
    .filter((paragraph) => isBox(paragraph))
    .map((paragraph) => ({
      id: String(paragraph.id),
      box: { x: paragraph.x, y: paragraph.y, width: paragraph.width, height: paragraph.height },
      math: false,
    }));
}

/** Where an anchor's paragraph is now (reactive): its layout paragraph's box while the layout
 * has it, else the box kept when the link was made. A kernel paragraph laid out in another kernel
 * or language than the anchor's is another paragraph: the kept box stands. */
export function anchorBox(docId: string, anchor: QuickLinkAnchor): PageBox {
  if (!anchor.blockId) return anchor.box;
  const version = anchor.translationVersion;
  const current = currentVersion();
  const foreign =
    !!version && (version.engine !== current.engine || version.language !== current.language);
  if (foreign) return anchor.box;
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

/** Where earlier builds kept a document's quick links: by library id, pages from 0 and block ids
 * marked `p:` or `m:`. Read once, into `QUICK_LINKS_PREFIX`, and removed. */
const LEGACY_PREFIX = 'quick-links:';
/** Where the quick links of a document that is not among Electron's recent ones are kept, by its
 * annotation key (`annotationKey`), in the form of Electron's files: pages from 1. Once the
 * document is among them, its links move to Electron's file. */
export const QUICK_LINKS_PREFIX = 'document-quick-links:';
const lists = new Map<string, Signal<QuickLink[]>>();

/** What each document's saved list was when it was last read or written: what a change is
 * compared with. */
const bases = new Map<string, StoredQuickLink[]>();

/** Electron's quick-links file of its recent document `recentId`. */
async function sharedPath(recentId: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(recentId));
  const name = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'));
  return `quick-links/${name.join('')}.json`;
}

/** This app's own key of document `docId`. It is the
 * library id of the document as first opened, and a page edit's new document keeps it
 * (`carryAnnotationKey`, `document-lineage.ts`), as Electron keeps a recent document's key when
 * it rewrites the PDF. */
export async function annotationKey(docId: string): Promise<string> {
  await lineageLoaded();
  return firstId(docId);
}

/** Gives document `to`, which a page edit made of `from`, `from`'s annotation key, so its quick
 * links stay with it. */
export async function carryAnnotationKey(from: string, to: string): Promise<void> {
  const links = await storedQuickLinks(from).catch(() => []);
  if (!(await carryLineage(from, to))) return;
  lists.delete(to);
  if (links.length) await saveOwn(to, links);
}

function isBox(value: unknown): value is PageBox {
  const box = value as Record<string, unknown> | null;
  return (
    !!box &&
    typeof box === 'object' &&
    ['x', 'y', 'width', 'height'].every((key) => Number.isFinite(box[key]))
  );
}

function isVersion(value: unknown): value is TranslationVersion {
  const version = value as Record<string, unknown> | null;
  return !!version && typeof version.engine === 'string' && typeof version.language === 'string';
}

/** A quick link as Electron saves it: pages counted from 1. */
export type StoredQuickLink = QuickLink;

/** An anchor read from Storage: Electron's (`base` 1), or an earlier build's (`base` 0, block ids
 * marked `p:` or `m:`, without the kernel). `null` when it is not one. */
function readAnchor(value: unknown, base: 0 | 1): QuickLinkAnchor | null {
  const anchor = value as Record<string, unknown> | null;
  if (!anchor || !Number.isInteger(anchor.page) || !isBox(anchor.box)) return null;
  const page = (anchor.page as number) - base;
  if (page < 0) return null;
  const { x, y, width, height } = anchor.box;
  const read: QuickLinkAnchor = { page, box: { x, y, width, height } };
  const block = anchor.blockId;
  if (typeof block === 'string' || typeof block === 'number')
    read.blockId = String(block).replace(base === 0 ? /^[pm]:/ : /^$/, '');
  if (base === 1 && isVersion(anchor.translationVersion))
    read.translationVersion = {
      engine: anchor.translationVersion.engine,
      language: anchor.translationVersion.language,
    };
  return read;
}

/** The quick links of a saved list, unreadable ones dropped. */
function readLinks(text: string | null, base: 0 | 1): QuickLink[] {
  try {
    const parsed = JSON.parse(text ?? '[]') as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((link: Record<string, unknown> | null) => {
      if (!link || typeof link.id !== 'string') return [];
      const origin = readAnchor(link.origin, base);
      const result = readAnchor(link.result, base);
      return origin && result ? [{ id: link.id, origin, result }] : [];
    });
  } catch {
    return [];
  }
}

const electronAnchor = (anchor: QuickLinkAnchor) => ({ ...anchor, page: anchor.page + 1 });

/** Quick links as Electron saves and shares them (pages from 1). */
export function electronQuickLinks(links: readonly QuickLink[]): StoredQuickLink[] {
  return links.map((link) => ({
    id: link.id,
    origin: electronAnchor(link.origin),
    result: electronAnchor(link.result),
  }));
}

/** Keeps `links` in this app's own storage, under `docId`'s annotation key. */
async function saveOwn(docId: string, links: readonly QuickLink[]): Promise<void> {
  const key = QUICK_LINKS_PREFIX + (await annotationKey(docId));
  await Storage.setItem(key, JSON.stringify(electronQuickLinks(links)));
}

/** The quick links this app keeps itself for `docId`: under its annotation key, else the list an
 * earlier build kept under its library id, else the links a device sent along in its PDF
 * (Electron's transfer quick links). `null` without any of them. */
async function ownQuickLinks(docId: string): Promise<QuickLink[] | null> {
  const saved = await Storage.getItem(QUICK_LINKS_PREFIX + (await annotationKey(docId)));
  if (saved !== null) return readLinks(saved, 1);
  const legacy = await Storage.getItem(LEGACY_PREFIX + docId);
  if (legacy !== null) return readLinks(legacy, 0);
  const transfer = await Pdf.transferQuickLinks(docId).catch(() => '');
  return transfer ? readLinks(transfer, 1) : null;
}

async function removeOwn(docId: string): Promise<void> {
  await Storage.removeItem(QUICK_LINKS_PREFIX + (await annotationKey(docId)));
  await Storage.removeItem(LEGACY_PREFIX + docId);
}

/** Document `docId`'s saved quick links: for one of Electron's recent documents those of its
 * file there, which first takes over the ones this app kept itself. Rejects when the file cannot
 * be read, and leaves it as it is. */
export async function storedQuickLinks(docId: string): Promise<QuickLink[]> {
  const recentId = untracked(() => recentIdOf(docId));
  let links: QuickLink[];
  if (recentId) {
    const path = await sharedPath(recentId);
    const text = await UserData.read(path);
    let file = parseQuickLinksFile(text);
    const stored = await Storage.getItem(QUICK_LINKS_PREFIX + (await annotationKey(docId)));
    const kept = stored !== null || text === null ? await ownQuickLinks(docId) : null;
    if (kept) {
      file = mergeQuickLinks(file, [], electronQuickLinks(kept));
      await UserData.write(path, JSON.stringify(file));
      await removeOwn(docId);
    }
    links = readLinks(JSON.stringify(file), 1);
  } else {
    links = (await ownQuickLinks(docId)) ?? [];
    if (links.length) {
      await saveOwn(docId, links);
      await Storage.removeItem(LEGACY_PREFIX + docId);
    }
  }
  bases.set(docId, electronQuickLinks(links));
  return links;
}

/** Saves document `docId`'s quick links: in Electron's file only what changed since they were
 * read. Rejects when that file cannot be read or written. */
export async function storeQuickLinks(docId: string, links: readonly QuickLink[]): Promise<void> {
  const recentId = untracked(() => recentIdOf(docId));
  if (!recentId) {
    await saveOwn(docId, links);
    return;
  }
  if (!bases.has(docId)) await storedQuickLinks(docId);
  const next = electronQuickLinks(links);
  const path = await sharedPath(recentId);
  const file = parseQuickLinksFile(await UserData.read(path));
  await UserData.write(path, JSON.stringify(mergeQuickLinks(file, bases.get(docId)!, next)));
  bases.set(docId, next);
}

/** Takes over the quick links Electron changed in the documents shown here, when this app
 * becomes active again. */
export async function reloadQuickLinks(): Promise<void> {
  for (const [docId, list] of [...lists]) {
    if (!untracked(() => recentIdOf(docId))) continue;
    const before = untracked(list);
    const links = await storedQuickLinks(docId).catch(() => null);
    if (links && untracked(list) === before && JSON.stringify(links) !== JSON.stringify(before))
      list.set(links);
  }
}

/** Electron's quick links of a list a device sent (pages from 1), as this app keeps them. */
export function quickLinksFromElectron(links: unknown): QuickLink[] {
  return readLinks(JSON.stringify(links ?? []), 1);
}

/** The saved quick links of a document, read from Storage on first use. */
export function quickLinksOf(docId: string): Signal<QuickLink[]> {
  let list = lists.get(docId);
  if (!list) {
    const created = signal<QuickLink[]>([]);
    list = created;
    lists.set(docId, created);
    void storedQuickLinks(docId).then(
      (links) =>
        created.update((current) => [
          ...links,
          ...current.filter((link) => !links.some((other) => other.id === link.id)),
        ]),
      (error: unknown) => notice.set(errorMessage(error)),
    );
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
  if (block)
    return {
      page,
      box: block.box,
      blockId: block.id,
      ...(block.math ? { translationVersion: untracked(currentVersion) } : {}),
    };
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
      await storeQuickLinks(doc.id, untracked(list));
    } catch {
      list.update((links) => links.filter((other) => other.id !== link.id));
      showToast(navText('quickLinkSaveFailed'));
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
