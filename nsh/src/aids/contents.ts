import { cleanup, computed, effect, signal, untracked } from 'nsh';
import type { OutlineItem, PdfInfo } from 'pdf-native';
import { documentPageLines } from './pageLines';
import { outlineTopicSentences, type OutlineTopicSentence } from './outlineTopics';
import { readingAids } from './preferences';
import { isTopicSentence } from './topicClassifier';
import { at } from './strings';
import { generateToc, type TocLine, type TocPhase, type TocSource } from './toc';

/** Where Edit › Generate Table of Contents is. */
export type TocGenerationState =
  | { status: 'idle' }
  | { status: 'running'; docId: string; phase: TocPhase; done: number; total: number }
  | { status: 'done'; docId: string; source: TocSource; count: number }
  | { status: 'empty' | 'error'; docId: string };

/** The generation in progress or just finished, for the sidebar's banner. */
export const tocGeneration = signal<TocGenerationState>({ status: 'idle' });

/** Generated contents by document id, kept for the session. Generated entries are plain
 * `OutlineItem`s (zero-based pages), so the sidebar draws them as it draws bookmarks. */
const generated = signal<ReadonlyMap<string, OutlineItem[]>>(new Map());

let controller: AbortController | null = null;
let dismissTimer: ReturnType<typeof setTimeout> | undefined;

/** Page lines read for contents and topic sentences, by `docId:index`. */
const lineCache = new Map<string, Promise<TocLine[]>>();
const LINE_CACHE_LIMIT = 400;

function pageLines(doc: PdfInfo, index: number): Promise<TocLine[]> {
  const key = `${doc.id}:${index}`;
  let lines = lineCache.get(key);
  if (!lines) {
    if (lineCache.size >= LINE_CACHE_LIMIT) lineCache.clear();
    lines = documentPageLines(doc.id, index, doc.pages[index]).catch(() => []);
    lineCache.set(key, lines);
  }
  return lines;
}

/** The contents the sidebar lists for a document: its bookmarks, or, when it has none, the
 * contents generated for it this session. */
export function contentsOutline(docId: string, bookmarks: OutlineItem[]): OutlineItem[] {
  return bookmarks.length ? bookmarks : (generated().get(docId) ?? []);
}

/** Whether Edit › Generate Table of Contents is offered (Settings › Experimental). */
export const tocGenerationEnabled = computed(() => readingAids().tocGenerationEnabled);

/** What the sidebar banner says about the generation, or `null` when there is none. */
export const tocGenerationMessage = computed<string | null>(() => {
  const state = tocGeneration();
  switch (state.status) {
    case 'idle':
      return null;
    case 'running':
      return at('tocReading', { done: state.done, total: state.total });
    case 'done':
      return at(state.source === 'toc-page' ? 'tocDoneToc' : 'tocDoneHeadings', {
        count: state.count,
      });
    case 'empty':
      return at('tocEmpty');
    case 'error':
      return at('tocFailed');
  }
});

/** Hides the banner of a finished generation. */
export function dismissTocGeneration(): void {
  clearTimeout(dismissTimer);
  if (tocGeneration().status !== 'running') tocGeneration.set({ status: 'idle' });
}

/** Stops the generation in progress. */
export function cancelTocGeneration(): void {
  if (tocGeneration().status === 'running') controller?.abort();
}

/** Builds contents for `doc` from its text (Edit › Generate Table of Contents). A document
 * with bookmarks keeps them: resolves `'exists'` and changes nothing, for the caller's notice.
 * Otherwise resolves when the generation ends, its outcome in `tocGeneration`. */
export async function generateContents(
  doc: PdfInfo,
  bookmarks: OutlineItem[],
): Promise<'exists' | 'started'> {
  if (bookmarks.length) return 'exists';
  if (tocGeneration().status === 'running') return 'started';
  controller?.abort();
  clearTimeout(dismissTimer);
  const run = (controller = new AbortController());
  const total = doc.pages.length;
  tocGeneration.set({ status: 'running', docId: doc.id, phase: 'toc-page', done: 0, total });
  try {
    const result = await generateToc({
      numPages: total,
      signal: run.signal,
      getPageLines: (number) => pageLines(doc, number - 1),
      onProgress: ({ phase, done }) => {
        if (run === controller)
          tocGeneration.set({ status: 'running', docId: doc.id, phase, done, total });
      },
    });
    if (run !== controller) return 'started';
    if (!result.items.length || !result.source) {
      tocGeneration.set({ status: 'empty', docId: doc.id });
      return 'started';
    }
    const items = result.items.map((entry) => ({
      label: entry.title,
      page: entry.page - 1,
      depth: entry.depth,
    }));
    generated.set(new Map([...generated(), [doc.id, items]]));
    tocGeneration.set({
      status: 'done',
      docId: doc.id,
      source: result.source,
      count: items.length,
    });
    dismissTimer = setTimeout(dismissTocGeneration, 5000);
  } catch (error) {
    if (run !== controller) return 'started';
    tocGeneration.set(
      error instanceof Error && error.name === 'AbortError'
        ? { status: 'idle' }
        : { status: 'error', docId: doc.id },
    );
  } finally {
    if (run === controller) controller = null;
  }
  return 'started';
}

/** The topic sentences listed under contents entries, by entry index (Settings › Experimental ›
 * Show topic sentences in outline). The document's text is read from the first entry's page on,
 * eight pages per update, while `visible` (the Contents tab is shown) holds. Call it in a
 * component: the scan stops with it. */
export function useOutlineTopicSentences(
  doc: () => PdfInfo,
  outline: () => OutlineItem[],
  visible: () => boolean,
): () => ReadonlyMap<number, OutlineTopicSentence[]> {
  const sections = signal<ReadonlyMap<number, OutlineTopicSentence[]>>(new Map());
  let run = 0;
  let completed = '';
  effect(() => {
    const enabled = readingAids().outlineTopicSentencesEnabled;
    const items = outline();
    const current = doc();
    const shown = visible();
    const id = `${current.id}|${JSON.stringify(items)}`;
    const scan = ++run;
    if (!enabled || !items.length) {
      completed = '';
      untracked(() => sections().size && sections.set(new Map()));
      return;
    }
    if (!shown || completed === id) return;
    void (async () => {
      const anchors = items.map((item, index) => ({
        id: String(index),
        title: item.label,
        page: item.page + 1,
      }));
      const lines = new Map<number, TocLine[]>();
      const publish = () => {
        const found = outlineTopicSentences(anchors, lines);
        sections.set(new Map([...found].map(([index, list]) => [Number(index), list])));
      };
      const first = Math.max(0, Math.min(...items.map((item) => item.page)));
      for (let index = first; index < current.pages.length; index++) {
        lines.set(index + 1, await pageLines(current, index));
        if (scan !== run) return;
        if ((index - first) % 8 === 7) publish();
      }
      publish();
      completed = id;
    })();
  });
  cleanup(() => run++);
  return computed(() => {
    const kept = new Map<number, OutlineTopicSentence[]>();
    for (const [id, list] of sections()) {
      const accepted = list.filter((item) => isTopicSentence(item.paragraph, item.sentence));
      if (accepted.length) kept.set(id, accepted);
    }
    return kept;
  });
}
