import { batch, signal, untracked } from 'nsh';
import { Pdf, type PageSize, type PdfInfo } from 'pdf-native';
import { type Annotation, type AnnotationRect, annotationsSaved } from '../annotations/state';
import { errorMessage, replaceSharedDocument } from '../backend';
import { library, noteFileHash, recentIdOf, replaceInLibrary } from '../library';
import { preferences } from '../settings/preferences';
import { toElectron } from '../storage/annotations-file';
import { carryAnnotationKey } from '../navigation/quick-links';
import { activeTab, notice, replaceDocument, type Tab, tabs } from '../session';
import type { GalleryString } from './strings';

/** Saving page edits.
 *
 * The Electron app rewrites the PDF in place and keeps its annotation key. Here a document is
 * its library copy under the hash of its bytes (the file the user opened is never written), so
 * an edit saves a new library document (`Pdf.editPages`) and the tab switches to it
 * (`replaceDocument`): the library lists the new id in place of the old one, and the render and
 * page text caches, keyed by id, cannot show the old pages. Annotations follow their pages to
 * `<dataDir>/annotations/<newId>.json`, as Electron's `arrangePageAnnotations` moves them: a page
 * used again, or pasted from elsewhere, gets copies with new ids; a deleted page's are dropped;
 * a turned page's rects turn with it.
 *
 * Undo and redo switch between the ids, which stay in the library while the history holds
 * them; an id the history lets go of is discarded unless a tab, the library list or the page
 * clipboard still names it. As in Electron, an edit cannot be undone (or redone) once the
 * annotations of the document it would leave changed since, as they would be lost.
 *
 * The history lives in memory, so the documents it kept are left in the library when the app
 * quits. The native store marks every document an edit makes (an import of the same bytes
 * clears the mark), and `sweepHistoryDocuments` discards, at launch, the marked ones that the
 * library list and the tabs do not name. */

/** One page of an edited document: page `page` of library document `doc`, turned clockwise by
 * `turns` quarter turns and then scaled by `scale` (1 when left out; Edit › Align Page Widths
 * and Heights). `size` is its size before turning, rotation applied. */
export interface SourcePage {
  doc: string;
  page: number;
  turns: number;
  scale?: number;
  size: PageSize;
}

/** Pages copied in the gallery, with their annotations as they were. Pasting inserts copies of
 * them from `doc`, which the history or a tab keeps in the library, into any document. */
export interface PageClipboard {
  doc: string;
  pages: number[];
  sizes: PageSize[];
  annotations: Annotation[];
}

export const pageClipboard = signal<PageClipboard | null>(null);
/** Whether an edit, an undo or a redo is being saved. */
export const editing = signal(false);
/** Bumped whenever the history changes, for menus that show what undo and redo would do. */
export const historyVersion = signal(0);

interface HistoryEntry {
  before: PdfInfo;
  after: PdfInfo;
  /** The annotations as saved with each side; undo needs `after`'s unchanged, redo `before`'s. */
  beforeAnnotations: string;
  afterAnnotations: string;
  selectionBefore: number[];
  selectionAfter: number[];
  /** For each page of `after`, the page of `before` it is (its first use), or null for a copy. */
  order: (number | null)[];
}

const HISTORY_DEPTH = 30;
const undoStack: HistoryEntry[] = [];
const redoStack: HistoryEntry[] = [];

export type EditOutcome =
  { selection: number[]; message: GalleryString } | { message: GalleryString };

/** The latest switch of a tab's document by an edit, an undo or a redo. `from` gives, for each
 * page of `after`, the page of `before` it is, or null for a page `before` did not have: the
 * gallery moves each tile from where its page was, whichever command made the switch. */
export interface PageMove {
  before: string;
  after: string;
  from: (number | null)[];
}

export const lastMove = signal<PageMove | null>(null);

function newAnnotationId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function parseAnnotations(json: string): Annotation[] {
  try {
    const items = JSON.parse(json) as unknown;
    return Array.isArray(items) ? (items as Annotation[]) : [];
  } catch {
    return [];
  }
}

/** Rects in page points from the top left of a `size` page, turned clockwise `turns` times
 * with it. */
export function turnRects(
  rects: AnnotationRect[],
  size: PageSize,
  turns: number,
): AnnotationRect[] {
  let height = size.height;
  let width = size.width;
  let turned = rects;
  for (let turn = 0; turn < ((turns % 4) + 4) % 4; turn++) {
    const frameHeight = height;
    turned = turned.map((rect) => ({
      x: frameHeight - rect.y - rect.height,
      y: rect.x,
      width: rect.height,
      height: rect.width,
    }));
    [width, height] = [height, width];
  }
  return turned;
}

/** Rects grown or shrunk with their page by `scale` (none when it is left out). */
function scaleRects(rects: AnnotationRect[], scale = 1): AnnotationRect[] {
  if (scale === 1) return rects;
  return rects.map((rect) => ({
    x: rect.x * scale,
    y: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  }));
}

/** The annotations of the document `pages` makes of `base` and other documents. `byDoc` holds
 * each source document's annotations; the first use of a page of `base` keeps their ids. */
export function carryAnnotations(
  pages: readonly SourcePage[],
  base: string,
  byDoc: ReadonlyMap<string, readonly Annotation[]>,
  newId: () => string = newAnnotationId,
): Annotation[] {
  const used = new Set<number>();
  const carried: Annotation[] = [];
  pages.forEach((source, position) => {
    const first = source.doc === base && !used.has(source.page);
    if (source.doc === base) used.add(source.page);
    for (const annotation of byDoc.get(source.doc) ?? []) {
      if (annotation.page !== source.page) continue;
      carried.push({
        ...annotation,
        id: first ? annotation.id : newId(),
        page: position,
        rects: scaleRects(turnRects(annotation.rects, source.size, source.turns), source.scale),
      });
    }
  });
  return carried;
}

/** Copies `pages` of `doc` to the page clipboard. */
export async function copyPages(doc: PdfInfo, pages: number[]): Promise<void> {
  await annotationsSaved();
  const annotations = parseAnnotations(await Pdf.annotations(doc.id)).filter((annotation) =>
    pages.includes(annotation.page),
  );
  pageClipboard.set({
    doc: doc.id,
    pages: [...pages],
    sizes: pages.map((page) => ({ ...doc.pages[page] })),
    annotations,
  });
}

function referenced(id: string): boolean {
  return (
    untracked(tabs).some((tab) => untracked(tab.document)?.id === id) ||
    untracked(library).some((entry) => entry.id === id) ||
    untracked(pageClipboard)?.doc === id ||
    [...undoStack, ...redoStack].some((entry) => entry.before.id === id || entry.after.id === id)
  );
}

function discardUnreferenced(ids: Iterable<string>): void {
  for (const id of new Set(ids))
    if (!referenced(id)) void Pdf.discardDocument(id).catch(() => undefined);
}

function changed(): void {
  historyVersion.update((version) => version + 1);
}

/** Discards the documents an earlier run's undo history left in the library. Call once at
 * launch, after `loadLibrary`, before any edit. */
export async function sweepHistoryDocuments(): Promise<void> {
  const keep = new Set(untracked(library).map((entry) => entry.id));
  for (const tab of untracked(tabs)) {
    const id = untracked(tab.document)?.id;
    if (id) keep.add(id);
  }
  const clipboard = untracked(pageClipboard)?.doc;
  if (clipboard) keep.add(clipboard);
  for (const entry of [...undoStack, ...redoStack]) keep.add(entry.before.id).add(entry.after.id);
  await Pdf.sweepHistoryDocuments([...keep]).catch(() => []);
}

/** Electron saves a page edit into the document's file. Does so for one of its recent documents,
 * and resolves with whether the file now is document `to`; when it cannot be written, the edited
 * document stays a copy of this app's. */
export async function writeEdit(from: string, to: string): Promise<boolean> {
  const recentId = recentIdOf(from);
  if (!recentId) return false;
  try {
    const { engine } = untracked(preferences);
    const result = await replaceSharedDocument({
      recentId,
      file: Pdf.documentPath(to),
      annotations: parseAnnotations(await Pdf.annotations(to)).map((item) =>
        toElectron(item as unknown as Record<string, unknown>, engine),
      ),
    });
    if (result.hash) await noteFileHash(recentId, from, result.hash);
    if (result.warning) notice.set(result.warning);
    return true;
  } catch (error) {
    notice.set(errorMessage(error));
    return false;
  }
}

/** Shows `info` in `tab` in place of `current`, and in the library list where `current` was,
 * with its pin and opening time: Electron saves an edit into the same recent entry. */
async function install(
  tab: Tab,
  current: PdfInfo,
  info: PdfInfo,
  from: (number | null)[],
): Promise<void> {
  await carryAnnotationKey(current.id, info.id);
  await replaceInLibrary(current.id, info, await writeEdit(current.id, info.id));
  if (untracked(tab.document)?.id !== current.id) return;
  lastMove.set({ before: current.id, after: info.id, from });
  if (untracked(activeTab) === tab) replaceDocument(info);
  else
    batch(() => {
      tab.document.set(info);
      if (untracked(tab.page) >= info.pages.length) tab.page.set(info.pages.length - 1);
    });
}

async function exclusive<T>(run: () => Promise<T>): Promise<T | null> {
  if (untracked(editing)) return null;
  editing.set(true);
  try {
    return await run();
  } finally {
    editing.set(false);
  }
}

/** Saves the document `pages` makes of `base` (and pages of other documents) as the tab's
 * document. `selection` is what the gallery selects afterwards, `previous` what it selected
 * before, for undo. Resolves to null when another edit is running. */
export function editDocument(
  tab: Tab,
  base: PdfInfo,
  pages: SourcePage[],
  previous: number[],
  selection: number[],
): Promise<EditOutcome | null> {
  return exclusive(async () => {
    await annotationsSaved();
    const beforeAnnotations = await Pdf.annotations(base.id);
    const byDoc = new Map<string, readonly Annotation[]>();
    const clipboard = untracked(pageClipboard);
    if (clipboard) byDoc.set(clipboard.doc, clipboard.annotations);
    byDoc.set(base.id, parseAnnotations(beforeAnnotations));
    const info = await Pdf.editPages(
      base.id,
      pages.map(({ doc, page, turns, scale }) => ({ doc, page, turns, scale: scale ?? 1 })),
    );
    const afterAnnotations = JSON.stringify(carryAnnotations(pages, base.id, byDoc));
    await Pdf.saveAnnotations(info.id, afterAnnotations);
    const dropped = redoStack.filter((entry) => entry.before.id === base.id);
    for (const entry of dropped) redoStack.splice(redoStack.indexOf(entry), 1);
    const used = new Set<number>();
    const order = pages.map((page) => {
      if (page.doc !== base.id || used.has(page.page)) return null;
      used.add(page.page);
      return page.page;
    });
    undoStack.push({
      before: base,
      after: info,
      order,
      beforeAnnotations,
      afterAnnotations,
      selectionBefore: previous,
      selectionAfter: selection,
    });
    const trimmed = undoStack.length > HISTORY_DEPTH ? undoStack.splice(0, 1) : [];
    await install(tab, base, info, order);
    discardUnreferenced(
      [
        ...dropped.map((entry) => entry.after.id),
        ...trimmed.map((entry) => entry.before.id),
      ].filter((id) => id !== info.id),
    );
    changed();
    return { selection, message: 'saved' as const };
  });
}

export function canUndo(id: string): boolean {
  historyVersion();
  return undoStack.some((entry) => entry.after.id === id);
}

export function canRedo(id: string): boolean {
  historyVersion();
  return redoStack.some((entry) => entry.before.id === id);
}

/** Takes the entries that lead back from `id` off the undo stack, as their documents' later
 * annotations would be lost. */
function dropUndoChain(id: string): string[] {
  const released: string[] = [];
  let at = id;
  for (;;) {
    const index = undoStack.findLastIndex((entry) => entry.after.id === at);
    if (index < 0) return released;
    const [entry] = undoStack.splice(index, 1);
    released.push(entry.before.id);
    at = entry.before.id;
  }
}

/** Reverts the latest edit that made `current`. */
export function undoEdit(tab: Tab, current: PdfInfo): Promise<EditOutcome | null> {
  return exclusive(async () => {
    const index = undoStack.findLastIndex((entry) => entry.after.id === current.id);
    if (index < 0) return { message: 'nothingToUndo' as const };
    const entry = undoStack[index];
    await annotationsSaved();
    if ((await Pdf.annotations(current.id)) !== entry.afterAnnotations) {
      discardUnreferenced(dropUndoChain(current.id));
      changed();
      return { message: 'staleUndo' as const };
    }
    undoStack.splice(index, 1);
    redoStack.push({ ...entry, beforeAnnotations: await Pdf.annotations(entry.before.id) });
    const from = entry.before.pages.map((_, page) => {
      const position = entry.order.indexOf(page);
      return position < 0 ? null : position;
    });
    await install(tab, current, entry.before, from);
    changed();
    return { selection: entry.selectionBefore, message: 'undone' as const };
  });
}

/** Saves again the latest undone edit of `current`. */
export function redoEdit(tab: Tab, current: PdfInfo): Promise<EditOutcome | null> {
  return exclusive(async () => {
    const index = redoStack.findLastIndex((entry) => entry.before.id === current.id);
    if (index < 0) return { message: 'nothingToRedo' as const };
    const [entry] = redoStack.splice(index, 1);
    await annotationsSaved();
    if ((await Pdf.annotations(current.id)) !== entry.beforeAnnotations) {
      discardUnreferenced([entry.after.id]);
      changed();
      return { message: 'staleRedo' as const };
    }
    undoStack.push(entry);
    await install(tab, current, entry.after, entry.order);
    changed();
    return { selection: entry.selectionAfter, message: 'redone' as const };
  });
}
