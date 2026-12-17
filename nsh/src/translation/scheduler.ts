import { signal, type Signal, untracked } from 'nsh';
import { Pdf } from 'pdf-native';
import {
  BackendError,
  errorMessage,
  type EngineId,
  mathLayout,
  mathPage,
  type MathParagraph,
  mathProgress,
  pageLayout,
  registerDocument,
  translateText,
  type LayoutParagraph,
} from '../backend';
import {
  preferences,
  translationProfile,
  translationScope,
  type TranslationProfile,
} from '../settings/preferences';
import { activeEngine, kernelService } from './engines';
import { translatingPages } from './state';

/** Paragraphs with fewer letters than this stay as they are. */
const MIN_LETTERS = 3;

/** Pages translated at the same time: the "Parallel pages" setting. */
function pageConcurrency(): number {
  return untracked(preferences).pageConcurrency;
}

/** Paragraphs of one page translated at the same time: the "Parallel
 * translations" setting. */
function paragraphConcurrency(): number {
  return untracked(preferences).concurrency;
}

/** Pages translated ahead of the current page, in the scroll direction, and
 * behind it: the translation mode's. */
function scope(): { ahead: number; behind: number } {
  return untracked(translationScope);
}

/** A page the Fast or Precise kernel translated: a one-page library document
 * (`Pdf.importTranslatedPage`) drawn in place of the page, as Electron's
 * reader draws the kernel's PDF instead of the original, and its paragraphs. */
export interface MathTranslation {
  docId: string;
  paragraphs: MathParagraph[];
  cached: boolean;
  model: string;
}

/** What is known of one page in one language: its paragraph boxes and the
 * translations that came back, by paragraph id (`pdf_inspector`), or the
 * kernel's translated page (`math`) and, while the kernel works, how far it
 * is (`progress`, 0 to 1). */
export interface PageTranslation {
  paragraphs: LayoutParagraph[];
  translations: Record<number, string>;
  math?: MathTranslation;
  progress?: number;
  error?: string;
}

/** One page's translation in one language with one kernel and translation
 * profile (source language and service), shared by every layer showing that
 * page and kept for the session. */
export interface PageJob {
  readonly key: string;
  readonly docId: string;
  readonly index: number;
  readonly heightPt: number;
  readonly language: string;
  /** The kernel that translates it (`activeEngine` when the job was made). */
  readonly engine: EngineId;
  /** The settings the job's requests carry, as they were when it was made. */
  readonly profile: TranslationProfile;
  readonly state: Signal<PageTranslation>;
  users: number;
  laidOut: boolean;
  finished: boolean;
  retried: boolean;
  failed: Set<number>;
  controller: AbortController | null;
}

const jobs = new Map<string, PageJob>();
const documents = new Map<string, Promise<string>>();
const listeners = new Set<(job: PageJob) => void>();
let current = 0;
let currentKnown = false;
let direction = 1;
let running = 0;

/** Calls `listener` each time a page's paragraphs or translations change
 * (the search merges translated matches again). Returns its removal. */
export function onPageTranslation(listener: (job: PageJob) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(job: PageJob): void {
  for (const listener of listeners) listener(job);
}

/** Tells the scheduler which page (zero-based) the reader shows now. Pages
 * near it, in the direction of scrolling, are translated first; pages that
 * fall out of range stop. */
export function setCurrentPage(index: number): void {
  if (currentKnown && index !== current) direction = index > current ? 1 : -1;
  current = index;
  currentKnown = true;
  for (const job of jobs.values()) if (job.controller && !inScope(job)) job.controller.abort();
  schedule();
}

/** The shared job for a page in a language, made on first use. It reads the
 * translation settings and the kernel: called inside a computed, changing
 * the source language, the service or the kernel hands out a new job, keyed
 * by them. */
export function pageJob(docId: string, index: number, heightPt: number, language: string): PageJob {
  const profile = translationProfile();
  const engine = activeEngine();
  const key = `${docId}:${index}:${language}:${engine}:${profile.key}`;
  let job = jobs.get(key);
  if (!job) {
    job = {
      key,
      docId,
      index,
      heightPt,
      language,
      engine,
      profile: { ...profile, language },
      state: signal<PageTranslation>({ paragraphs: [], translations: {} }),
      users: 0,
      laidOut: false,
      finished: false,
      retried: false,
      failed: new Set(),
      controller: null,
    };
    jobs.set(key, job);
  }
  return job;
}

/** The translation settings changed: stop pages now out of scope and start
 * those the new scope or parallelism lets in. */
export function reschedule(): void {
  for (const job of jobs.values()) if (job.controller && !inScope(job)) job.controller.abort();
  schedule();
}

/** A layer shows `job`'s page: translate it when its turn comes. */
export function acquire(job: PageJob): void {
  job.users++;
  schedule();
}

/** A layer stopped showing `job`'s page: stop translating it once no layer
 * shows it. What came back stays. */
export function release(job: PageJob): void {
  job.users = Math.max(0, job.users - 1);
  if (!job.users) job.controller?.abort();
  schedule();
}

/** How far ahead of the current page `job`'s page is, in the scroll
 * direction (negative: behind). */
function ahead(job: PageJob): number {
  return (job.index - current) * direction;
}

function inScope(job: PageJob): boolean {
  if (!currentKnown) return true;
  const distance = ahead(job);
  const { ahead: pagesAhead, behind } = scope();
  return distance >= -behind && distance <= pagesAhead;
}

/** Lower comes first: the current page, then pages ahead, then behind. */
function priority(job: PageJob): number {
  const distance = ahead(job);
  return distance >= 0 ? distance : scope().ahead - distance;
}

let scheduled = false;

/** Runs `pump` once after the current reactive run, so callers inside
 * effects write no signals. */
function schedule(): void {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    pump();
  });
}

function pump(): void {
  while (running < pageConcurrency()) {
    let next: PageJob | null = null;
    for (const job of jobs.values())
      if (job.users && !job.finished && !job.controller && inScope(job))
        if (!next || priority(job) < priority(next)) next = job;
    if (!next) return;
    void run(next);
  }
}

function letters(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0;
}

/** The backend's id for a library document, registering it once. */
function backendDocument(docId: string): Promise<string> {
  let id = documents.get(docId);
  if (!id) {
    id = Pdf.documentBytes(docId).then((data) => registerDocument(data));
    documents.set(docId, id);
    id.catch(() => documents.delete(docId));
  }
  return id;
}

/** What a job's requests carry now: the current settings while they still
 * have the job's key (a new API key or parallelism applies at once), else
 * the job's own. */
function requestProfile(job: PageJob): TranslationProfile {
  const current = untracked(translationProfile);
  return current.key === job.profile.key ? { ...current, language: job.language } : job.profile;
}

async function translateParagraphs(job: PageJob, documentId: string, signal: AbortSignal) {
  const pending = job
    .state()
    .paragraphs.filter(
      (paragraph) =>
        job.state().translations[paragraph.id] === undefined &&
        !job.failed.has(paragraph.id) &&
        letters(paragraph.text) >= MIN_LETTERS,
    );
  const worker = async () => {
    for (let paragraph = pending.shift(); paragraph; paragraph = pending.shift()) {
      try {
        const profile = requestProfile(job);
        const translation = await translateText(documentId, paragraph.text, job.language, signal, {
          sourceLanguage: profile.sourceLanguage,
          translationService: profile.translationService,
          reuseTranslations: profile.reuseTranslations,
          concurrency: profile.concurrency,
        });
        const id = paragraph.id;
        job.state.update((state) => ({
          ...state,
          translations: { ...state.translations, [id]: translation },
        }));
        changed(job);
      } catch (error) {
        if (signal.aborted || (error instanceof BackendError && error.status === 404)) throw error;
        job.failed.add(paragraph.id);
        console.warn(`Page ${job.index + 1}, paragraph ${paragraph.id}: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: paragraphConcurrency() }, worker));
}

function progressId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return `page-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Translates the page with the Fast or Precise kernel as Electron's
 * `math-translation.mjs` does: the cache first, then the kernel, polling its
 * progress; the translated page is kept as a document and drawn instead. */
async function translateWithKernel(
  job: PageJob,
  engine: Exclude<EngineId, 'pdf_inspector'>,
  documentId: string,
  signal: AbortSignal,
): Promise<void> {
  const profile = requestProfile(job);
  const options = {
    sourceLanguage: profile.sourceLanguage,
    translationService: await kernelService(engine, profile.translationService),
    reuseTranslations: profile.reuseTranslations,
    threads: profile.concurrency,
    pageLimit: pageConcurrency(),
  };
  const page = job.index + 1;
  let result = await mathPage(
    documentId,
    engine,
    page,
    job.language,
    { ...options, cacheOnly: true },
    signal,
  );
  if (!result) {
    const id = progressId();
    const timer = setInterval(() => {
      void mathProgress(id, signal).then(
        (progress) => {
          if (!progress || signal.aborted) return;
          const fraction =
            typeof progress.percent === 'number'
              ? progress.percent / 100
              : progress.completed / progress.total;
          if (Number.isFinite(fraction))
            job.state.update((state) => ({ ...state, progress: Math.min(1, fraction) }));
        },
        () => {},
      );
    }, 500);
    try {
      job.state.update((state) => ({ ...state, progress: 0 }));
      result = await mathPage(
        documentId,
        engine,
        page,
        job.language,
        { ...options, cacheOnly: false, progressId: id },
        signal,
      );
    } finally {
      clearInterval(timer);
    }
  }
  if (!result) throw new Error('The kernel returned no page.');
  const [info, paragraphs] = await Promise.all([
    Pdf.importTranslatedPage(result.pdf),
    mathLayout(result.layoutKey, signal).catch(() => []),
  ]);
  const math = { docId: info.id, paragraphs, cached: result.cached, model: result.model };
  job.state.update((state) => ({ ...state, math, progress: undefined, error: undefined }));
  changed(job);
}

async function run(job: PageJob): Promise<void> {
  const controller = new AbortController();
  job.controller = controller;
  running++;
  translatingPages.set(running);
  try {
    let documentId = await backendDocument(job.docId);
    if (controller.signal.aborted) return;
    if (job.engine !== 'pdf_inspector') {
      try {
        await translateWithKernel(job, job.engine, documentId, controller.signal);
      } catch (error) {
        if (!(error instanceof BackendError && error.status === 404)) throw error;
        documents.delete(job.docId);
        documentId = await backendDocument(job.docId);
        await translateWithKernel(job, job.engine, documentId, controller.signal);
      }
      job.finished = true;
      return;
    }
    if (!job.laidOut) {
      let paragraphs: LayoutParagraph[];
      try {
        paragraphs = await pageLayout(documentId, job.index + 1, job.heightPt, controller.signal);
      } catch (error) {
        if (!(error instanceof BackendError && error.status === 404)) throw error;
        documents.delete(job.docId);
        documentId = await backendDocument(job.docId);
        paragraphs = await pageLayout(documentId, job.index + 1, job.heightPt, controller.signal);
      }
      job.laidOut = true;
      job.state.update((state) => ({ ...state, paragraphs }));
      changed(job);
    }
    await translateParagraphs(job, documentId, controller.signal);
    job.finished = true;
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof BackendError && error.status === 404 && !job.retried) {
      job.retried = true;
      documents.delete(job.docId);
    } else job.finished = true;
    if (job.engine !== 'pdf_inspector')
      job.state.update((state) => ({ ...state, progress: undefined, error: errorMessage(error) }));
    console.warn(`Page ${job.index + 1} was not translated: ${errorMessage(error)}`);
  } finally {
    job.controller = null;
    running--;
    translatingPages.set(running);
    pump();
  }
}
