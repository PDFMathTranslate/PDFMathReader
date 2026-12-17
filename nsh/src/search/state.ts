import { signal, type Signal } from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { backendState, errorMessage } from '../backend';
import { targetLanguage } from '../languages';
import { goToPage } from '../session';
import { onPageTranslation, pageJob } from '../translation/scheduler';
import { showTranslations } from '../translation/state';

export type SearchMode = 'fuzzy' | 'exact' | 'regex';
export const SEARCH_MODES: readonly SearchMode[] = ['fuzzy', 'exact', 'regex'];
/** How long typing pauses before the document is searched. */
export const SEARCH_DELAY_MS = 180;
/** How far a translation's cover reaches past its paragraph box, in font sizes. */
const COVER_MARGIN = 0.28;
/** How long a page's arriving translations settle before its matches are merged again. */
const REMERGE_DELAY_MS = 150;

/** A box in page points, top-left origin (the frame of `Pdf.pageText`). */
export interface SearchBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One match: a box per line of original text it covers, or the box of
 * the translated paragraph it is in. */
export interface SearchHit {
  /** Zero-based. */
  page: number;
  rects: SearchBox[];
  translated: boolean;
}

/** One document's search: what was asked and what was found, kept while
 * the app runs so each tab returns to its own search. */
export interface DocumentSearch {
  query: Signal<string>;
  mode: Signal<SearchMode>;
  hits: Signal<SearchHit[]>;
  /** The current match in `hits`, -1 for none. */
  index: Signal<number>;
  busy: Signal<boolean>;
  /** Why the last search failed, shown in place of the count. */
  failure: Signal<'invalidRegex' | 'searchFailed' | null>;
  /** The hits of each page, for the page layers. */
  byPage: () => Map<number, SearchHit[]>;
  generation: number;
  timer?: ReturnType<typeof setTimeout>;
}

const searches = new Map<string, DocumentSearch>();

/** The search of the document `docId`, made on first use. */
export function searchFor(docId: string): DocumentSearch {
  let search = searches.get(docId);
  if (!search) {
    const hits = signal<SearchHit[]>([]);
    let grouped: [SearchHit[], Map<number, SearchHit[]>] | null = null;
    search = {
      query: signal(''),
      mode: signal<SearchMode>('fuzzy'),
      hits,
      index: signal(-1),
      busy: signal(false),
      failure: signal(null),
      byPage: () => {
        const all = hits();
        if (grouped?.[0] !== all) {
          const pages = new Map<number, SearchHit[]>();
          for (const hit of all) pages.set(hit.page, [...(pages.get(hit.page) ?? []), hit]);
          grouped = [all, pages];
        }
        return grouped[1];
      },
      generation: 0,
    };
    searches.set(docId, search);
  }
  return search;
}

const fold = (text: string) => text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, '');

/** How many times `query` occurs in `text`, as `Pdf.searchPage` counts on
 * a page: a fuzzy query of several words counts once when all its words
 * are in `text`. A pattern JavaScript cannot read counts nothing. */
export function countMatches(text: string, query: string, mode: SearchMode): number {
  if (!query.trim()) return 0;
  if (mode === 'fuzzy') {
    const words = [...new Set(query.trim().split(/\s+/u).map(fold).filter(Boolean))];
    const folded = fold(text);
    if (words.length > 1) return words.every((word) => folded.includes(word)) ? 1 : 0;
    let count = 0;
    let at = folded.indexOf(words[0]);
    while (at !== -1) {
      count++;
      at = folded.indexOf(words[0], at + words[0].length);
    }
    return count;
  }
  try {
    const source = mode === 'regex' ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return [...text.replace(/\s+/gu, ' ').matchAll(new RegExp(source, 'giu'))].filter(
      (match) => match[0].length > 0,
    ).length;
  } catch {
    return 0;
  }
}

interface Cover extends SearchBox {
  translation: string;
}

/** The translated paragraphs shown over page `index` now, with the boxes
 * their opaque covers take. */
function covers(doc: PdfInfo, index: number): Cover[] {
  if (!showTranslations() || backendState().status !== 'ready') return [];
  const state = pageJob(doc.id, index, doc.pages[index].height, targetLanguage()).state();
  return state.paragraphs.flatMap((paragraph) => {
    const translation = state.translations[paragraph.id];
    if (translation === undefined) return [];
    const margin = Math.max(3, COVER_MARGIN * paragraph.fontSize);
    const height = Math.max(paragraph.height, paragraph.fontSize * 1.1);
    return [
      {
        x: paragraph.x - margin,
        y: paragraph.y - margin,
        w: paragraph.width + 2 * margin,
        h: height + 2 * margin,
        translation,
      },
    ];
  });
}

function inside(box: SearchBox, cover: SearchBox): boolean {
  const x = box.x + box.w / 2;
  const y = box.y + box.h / 2;
  return x >= cover.x && x <= cover.x + cover.w && y >= cover.y && y <= cover.y + cover.h;
}

/** A page's hits as the reader shows it: original text under a translation
 * gives way to matches in the translation, which are ordered among the
 * rest by their top edge. */
export function mergePage(
  page: number,
  original: SearchBox[][],
  shown: Cover[],
  query: string,
  mode: SearchMode,
): SearchHit[] {
  const visible = original
    .filter((rects) => !rects.every((rect) => shown.some((cover) => inside(rect, cover))))
    .map((rects) => ({ page, rects, translated: false }));
  if (!shown.length) return visible;
  const translated = shown.flatMap((cover) =>
    Array.from({ length: countMatches(cover.translation, query, mode) }, () => ({
      page,
      rects: [{ x: cover.x, y: cover.y, w: cover.w, h: cover.h }],
      translated: true,
    })),
  );
  return [...visible, ...translated].sort((a, b) => a.rects[0].y - b.rects[0].y);
}

/** `all` with page `page`'s hits replaced by `hits`, pages kept in order,
 * and where the current match `index` goes: the same match when it was on
 * another page, else the same place on its page, clamped; -1 when no match
 * is left, 0 when there was none and now is one. */
export function replacePageHits(
  all: SearchHit[],
  index: number,
  page: number,
  hits: SearchHit[],
): { hits: SearchHit[]; index: number } {
  const before = all.filter((hit) => hit.page < page);
  const after = all.filter((hit) => hit.page > page);
  const next = [...before, ...hits, ...after];
  if (!next.length) return { hits: next, index: -1 };
  const current = all[index];
  if (!current) return { hits: next, index: 0 };
  if (current.page !== page) return { hits: next, index: next.indexOf(current) };
  if (!hits.length) return { hits: next, index: Math.min(before.length, next.length - 1) };
  const onPage = index - all.findIndex((hit) => hit.page === page);
  return { hits: next, index: before.length + Math.min(onPage, hits.length - 1) };
}

/** What a search found in the original text of each page it reached, so a
 * page whose translations arrive later can be merged again. */
interface OriginalMatches {
  doc: PdfInfo;
  generation: number;
  query: string;
  mode: SearchMode;
  pages: Map<number, SearchBox[][]>;
  waiting: Set<number>;
  timer?: ReturnType<typeof setTimeout>;
}

const originals = new Map<string, OriginalMatches>();

function remerge(record: OriginalMatches): void {
  record.timer = undefined;
  const search = searchFor(record.doc.id);
  const pages = [...record.waiting];
  record.waiting.clear();
  if (search.generation !== record.generation) return;
  let hits = search.hits();
  let index = search.index();
  for (const page of pages) {
    const original = record.pages.get(page);
    if (!original) continue;
    const merged = mergePage(page, original, covers(record.doc, page), record.query, record.mode);
    ({ hits, index } = replacePageHits(hits, index, page, merged));
  }
  if (hits === search.hits()) return;
  search.hits.set(hits);
  search.index.set(index);
}

onPageTranslation((job) => {
  const record = originals.get(job.docId);
  if (!record?.pages.has(job.index) || job.language !== targetLanguage()) return;
  record.waiting.add(job.index);
  record.timer ??= setTimeout(() => remerge(record), REMERGE_DELAY_MS);
});

/** Scrolls the current match into view as Electron does: its first line 35% down the page area,
 * on its page or on another. */
function reveal(search: DocumentSearch): void {
  const hit = search.hits()[search.index()];
  const rect = hit?.rects[0];
  if (hit && rect) goToPage(hit.page, rect.y, rect.x);
}

async function run(doc: PdfInfo, search: DocumentSearch, generation: number): Promise<void> {
  const query = search.query();
  const mode = search.mode();
  const current = () => generation === search.generation;
  search.hits.set([]);
  search.index.set(-1);
  search.failure.set(null);
  search.busy.set(query.trim() !== '');
  originals.delete(doc.id);
  if (!query.trim()) return;
  const record: OriginalMatches = {
    doc,
    generation,
    query,
    mode,
    pages: new Map(),
    waiting: new Set(),
  };
  originals.set(doc.id, record);
  try {
    for (let page = 0; page < doc.pages.length; page++) {
      const found = await Pdf.searchPage(doc.id, page, query, mode);
      if (!current()) return;
      const original = found.map((match) => match.rects);
      record.pages.set(page, original);
      const hits = mergePage(page, original, covers(doc, page), query, mode);
      if (!hits.length) continue;
      search.hits.update((all) => [...all, ...hits]);
      if (search.index() < 0) {
        search.index.set(0);
        reveal(search);
      }
    }
  } catch (error) {
    if (!current()) return;
    const message = errorMessage(error);
    search.failure.set(
      message.startsWith('Invalid regular expression') ? 'invalidRegex' : 'searchFailed',
    );
    if (search.failure() === 'searchFailed') console.warn(`Search: ${message}`);
  } finally {
    if (current()) search.busy.set(false);
  }
}

/** Searches `doc` again after a short pause, dropping a search under way.
 * Writes no signal until then, so effects may call it. */
export function scheduleSearch(doc: PdfInfo, delay = SEARCH_DELAY_MS): void {
  const search = searchFor(doc.id);
  const generation = ++search.generation;
  clearTimeout(search.timer);
  search.timer = setTimeout(() => void run(doc, search, generation), delay);
}

/** Drops `docId`'s matches and any search under way; the query stays.
 * The signals change in a microtask, so effects may call it. */
export function clearSearch(docId: string): void {
  const search = searchFor(docId);
  const generation = ++search.generation;
  clearTimeout(search.timer);
  queueMicrotask(() => {
    if (generation !== search.generation) return;
    search.hits.set([]);
    search.index.set(-1);
    search.busy.set(false);
    search.failure.set(null);
  });
}

/** Moves `delta` matches on (negative: back), wrapping around, and shows it. */
export function stepMatch(docId: string, delta: number): void {
  const search = searchFor(docId);
  const count = search.hits().length;
  if (!count) return;
  search.index.set((((search.index() + delta) % count) + count) % count);
  reveal(search);
}
