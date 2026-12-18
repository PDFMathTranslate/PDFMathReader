import { computed, effect, signal, type Signal, untracked } from 'nsh';
import { Pdf } from 'pdf-native';
import {
  BackendError,
  backendState,
  documentLanguage,
  errorMessage,
  type EngineId,
  mathLayout,
  mathPage,
  type MathParagraph,
  mathProgress,
  pageLayout,
  referencesStart,
  registerDocument,
  translateParagraph,
  type LayoutParagraph,
} from '../backend';
import {
  preferences,
  setPreference,
  translationProfile,
  translationScope,
  type TranslationProfile,
  preferencesPending,
} from '../settings/preferences';
import {
  type ContinuationGroup,
  continuationGroup,
  rememberLayout,
  splitParagraphTranslation,
} from './continuation';
import { activeEngine, engineAvailability, engineReady, kernelService } from './engines';
import { onKernelRetry, reportKernelFailure, reportUnavailableKernel } from './kernelFailure';
import { readingAids } from '../aids/preferences';
import { withoutWatermarks } from '../aids/watermark';
import { remoteKernelFor, remoteKernelKey } from '../remote/remoteKernel';
import {
  type ParagraphRef,
  type ParagraphVersion,
  recordServiceOutcome,
  showTranslations,
  translatingPages,
} from './state';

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
  /** The translation each paragraph shows: its chosen version's. */
  translations: Record<number, string>;
  /** Every translation a paragraph had this session, oldest first (retranslations add one). */
  versions?: Record<number, ParagraphVersion[]>;
  /** Which of `versions` a paragraph shows, when not the newest. */
  chosen?: Record<number, number>;
  /** Paragraphs the service failed on. */
  failed?: number[];
  /** Paragraphs being retranslated now. */
  retranslating?: number[];
  math?: MathTranslation;
  progress?: number;
  error?: string;
  /** Why the page is left untranslated: after the reference list, or a document already in
   * the target language. */
  skipped?: 'references' | 'language';
}

/** Where a page stands in the translation queue. */
export type PageStatus = 'queued' | 'translating' | 'done' | 'failed' | 'skipped';

/** One page of the current document that the queue holds (shown or scheduled in the
 * background), with how much of it is translated (0 to 1). */
export interface QueuedPage {
  index: number;
  status: PageStatus;
  fraction: number;
  /** Translating with no measure of progress yet: the layout is still being read, or the
   * kernel has not reported a percentage (Electron's indeterminate page progress). */
  indeterminate?: boolean;
  /** Nothing of the page is with the translation service: it waits, reads its layout or
   * reads the cache (Electron's `cache-reading`, a grey fill). */
  cacheReading?: boolean;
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
  /** Scheduled by the translation mode without a layer showing it (reading ahead, whole
   * document). */
  background: boolean;
  /** Requests of this page now with the translation service rather than the cache. */
  requesting?: number;
}

const jobs = new Map<string, PageJob>();
const documents = new Map<string, Promise<string>>();
const listeners = new Set<(job: PageJob) => void>();
let current = 0;
let currentKnown = false;
let direction = 1;
let running = 0;
/** The document the reader shows: the last one a layer acquired a page of. */
let currentDoc: string | null = null;
/** Each document's page heights, for jobs of pages no layer has laid out yet. */
const pageHeights = new Map<string, Promise<number[]>>();
/** Documents Translate All Pages was chosen for: every page translates whatever the mode. */
const wholeDocuments = new Set<string>();
/** Stop All Tasks: nothing new starts until translation is asked for again. */
let stopped = false;
/** The document whose hidden translations wait until they are first shown: Electron's
 * `translationDeferred`, for a document opened with New document opens in › Manual. */
let deferredDoc: string | null = null;
/** Bumped whenever a job starts, ends or changes; the queue signals follow it. */
const queueVersion = signal(0);

/** Calls `listener` each time a page's paragraphs or translations change
 * (the search merges translated matches again). Returns its removal. */
export function onPageTranslation(listener: (job: PageJob) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function changed(job: PageJob): void {
  for (const listener of listeners) listener(job);
  bump();
}

let bumpScheduled = false;
function bump(): void {
  if (bumpScheduled) return;
  bumpScheduled = true;
  queueMicrotask(() => {
    bumpScheduled = false;
    queueVersion.update((value) => value + 1);
  });
}

function translatable(paragraph: LayoutParagraph): boolean {
  return letters(paragraph.text) >= MIN_LETTERS;
}

function pageStatus(job: PageJob): QueuedPage {
  const state = untracked(job.state);
  if (state.skipped) return { index: job.index, status: 'skipped', fraction: 1 };
  const cacheReading = !job.requesting;
  if (job.controller) {
    if (job.engine !== 'pdf_inspector')
      return {
        index: job.index,
        status: 'translating',
        fraction: state.progress ?? 0,
        indeterminate: state.progress === undefined,
        cacheReading,
      };
    const wanted = state.paragraphs.filter(translatable);
    const done = wanted.filter((paragraph) => state.translations[paragraph.id] !== undefined);
    return {
      index: job.index,
      status: 'translating',
      fraction: wanted.length ? done.length / wanted.length : 0,
      indeterminate: !state.paragraphs.length,
      cacheReading,
    };
  }
  if (job.finished)
    return {
      index: job.index,
      status: state.error || state.failed?.length ? 'failed' : 'done',
      fraction: 1,
    };
  return { index: job.index, status: 'queued', fraction: 0, cacheReading };
}

/** The pages of the current document the queue holds now, by page. */
export const translationQueue = computed<QueuedPage[]>(() => {
  queueVersion();
  if (!showTranslations()) return [];
  const pages = new Map<number, QueuedPage>();
  for (const job of jobs.values())
    if (job.docId === currentDoc && (job.users || job.background) && inScope(job) && isCurrent(job))
      pages.set(job.index, pageStatus(job));
  return [...pages.values()].sort((a, b) => a.index - b.index);
});

/** How much of the queue is translated, 0 to 100, or `null` while it is idle and complete:
 * the toolbar's progress ring. */
export const translationPercent = computed<number | null>(() => {
  const queue = translationQueue();
  if (!queue.some((page) => page.status === 'queued' || page.status === 'translating')) return null;
  const total = queue.reduce((sum, page) => sum + page.fraction, 0);
  return Math.floor((100 * total) / queue.length);
});

/** Whether no page of the queue is with the translation service, only reading the cache or
 * waiting (Electron's `translationTaskProgress.cacheOnly`): the ring's fill turns grey. */
export const translationCacheOnly = computed<boolean>(
  () => !translationQueue().some((page) => page.status === 'translating' && !page.cacheReading),
);

/** Counts a request of `job` with the translation service until `done` runs. */
function requesting(job: PageJob): { start: () => void; done: () => void } {
  let started = false;
  return {
    start: () => {
      if (started) return;
      started = true;
      job.requesting = (job.requesting ?? 0) + 1;
      bump();
    },
    done: () => {
      if (!started) return;
      started = false;
      job.requesting = Math.max(0, (job.requesting ?? 1) - 1);
      bump();
    },
  };
}

/** Whether `job` was made with the current settings (another language or service makes new
 * jobs; the old ones stay for when it comes back). */
/** A job's key: its page, language, kernel and profile, and for `pdf_inspector` whether
 * watermarks are removed and paragraph continuations joined (each changes the layout or the
 * requests). Reads those settings. */
function jobKey(
  docId: string,
  index: number,
  language: string,
  engine: EngineId,
  profileKey: string,
): string {
  const unmarked = engine === 'pdf_inspector' && readingAids().watermarkRemovalEnabled;
  const joined = engine === 'pdf_inspector' && preferences().paragraphContinuationDetection;
  const options = engine === 'pdf_inspector' ? {} : kernelOptions(engine);
  const tuned = Object.keys(options).length ? `:o${JSON.stringify(options)}` : '';
  return `${docId}:${index}:${language}:${engine}:${profileKey}${unmarked ? ':unmarked' : ''}${joined ? ':joined' : ''}${remoteKernelKey(engine)}${tuned}`;
}

/** The advanced options of Python kernel `engine` the user set, keys sorted (Electron's
 * `currentKernelAdvancedOptions`). */
function kernelOptions(engine: Exclude<EngineId, 'pdf_inspector'>) {
  const options = preferences().kernelAdvancedOptions[engine] ?? {};
  return Object.fromEntries(Object.entries(options).sort(([a], [b]) => a.localeCompare(b)));
}

function isCurrent(job: PageJob): boolean {
  return (
    job.key ===
    untracked(() =>
      jobKey(
        job.docId,
        job.index,
        preferences().targetLanguage,
        activeEngine(),
        translationProfile().key,
      ),
    )
  );
}

/** Tells the scheduler which page (zero-based) the reader shows now. Pages
 * near it, in the direction of scrolling, are translated first; pages that
 * fall out of range stop. */
export function setCurrentPage(index: number): void {
  if (currentKnown && index !== current) direction = index > current ? 1 : -1;
  current = index;
  currentKnown = true;
  for (const job of jobs.values()) if (job.controller && !inScope(job)) job.controller.abort();
  void planBackground();
  schedule();
}

/** The shared job for a page in a language, made on first use. It reads the
 * translation settings and the kernel: called inside a computed, changing
 * the source language, the service or the kernel hands out a new job, keyed
 * by them. A compare side passes its own kernel and profile (`lane`). */
export function pageJob(
  docId: string,
  index: number,
  heightPt: number,
  language: string,
  lane?: { engine: EngineId; profile: TranslationProfile },
): PageJob {
  const profile = lane?.profile ?? translationProfile();
  const engine = lane?.engine ?? activeEngine();
  const key = jobKey(docId, index, language, engine, profile.key);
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
      background: false,
    };
    jobs.set(key, job);
  }
  return job;
}

/** The translation settings changed: stop pages now out of scope and start
 * those the new scope or parallelism lets in. */
export function reschedule(): void {
  for (const job of jobs.values()) if (job.controller && !inScope(job)) job.controller.abort();
  void planBackground();
  schedule();
}

function heightsOf(docId: string): Promise<number[]> {
  let heights = pageHeights.get(docId);
  if (!heights) {
    heights = Pdf.open(docId).then((info) => info.pages.map((page) => page.height));
    pageHeights.set(docId, heights);
    heights.catch(() => pageHeights.delete(docId));
  }
  return heights;
}

/** Marks the pages the translation mode reaches beyond those on screen: the reading-ahead
 * window around the current page, or every page of the document. Jobs that fall out of it
 * stop unless a layer shows them. */
async function planBackground(): Promise<void> {
  const docId = currentDoc;
  const whole = !!docId && wholeDocuments.has(docId);
  const shown = untracked(showTranslations);
  if (shown && deferredDoc === docId) deferredDoc = null;
  const active =
    docId &&
    !stopped &&
    (shown || deferredDoc !== docId) &&
    untracked(backendState).status === 'ready' &&
    (whole || !shown || untracked(preferences).translationMode !== 'reading');
  let wanted = new Set<string>();
  if (active) {
    let heights: number[];
    try {
      heights = await heightsOf(docId);
    } catch {
      return;
    }
    if (docId !== currentDoc) return;
    const language = untracked(preferences).targetLanguage;
    const { ahead: pagesAhead, behind } = whole ? { ahead: Infinity, behind: Infinity } : scope();
    const first = Math.max(0, Number.isFinite(behind) ? current - Math.max(pagesAhead, behind) : 0);
    const last = Math.min(
      heights.length - 1,
      Number.isFinite(pagesAhead) ? current + Math.max(pagesAhead, behind) : heights.length - 1,
    );
    for (let index = first; index <= last; index++) {
      const job = untracked(() => pageJob(docId, index, heights[index], language));
      if (whole || inScope(job)) wanted.add(job.key);
    }
  }
  for (const job of jobs.values()) {
    const background = wanted.has(job.key);
    if (job.background === background) continue;
    job.background = background;
    if (!background && !job.users) job.controller?.abort();
  }
  bump();
  schedule();
}

/** The document the reader shows, opened with its translation shown or hidden. While it is
 * hidden no layer asks for its pages, so the reading scope is translated in the background, as
 * Electron goes on translating under the original text; `deferred` (Manual) waits instead until
 * the translation is first shown. */
export function setCurrentDocument(id: string | null, deferred = false): void {
  if (deferred && id) deferredDoc = id;
  if (!id || id === currentDoc) {
    if (deferred) void planBackground();
    return;
  }
  currentDoc = id;
  reportUnavailableKernel(id);
  void planBackground();
}

/** A layer shows `job`'s page: translate it when its turn comes. */
export function acquire(job: PageJob): void {
  job.users++;
  if (job.docId !== currentDoc) {
    currentDoc = job.docId;
    void planBackground();
  }
  bump();
  schedule();
}

/** A layer stopped showing `job`'s page: stop translating it once no layer
 * shows it. What came back stays. */
export function release(job: PageJob): void {
  job.users = Math.max(0, job.users - 1);
  if (!job.users && !job.background) job.controller?.abort();
  bump();
  schedule();
}

/** How far ahead of the current page `job`'s page is, in the scroll
 * direction (negative: behind). */
function ahead(job: PageJob): number {
  return (job.index - current) * direction;
}

function inScope(job: PageJob): boolean {
  if (!currentKnown || (job.background && wholeDocuments.has(job.docId))) return true;
  const distance = ahead(job);
  const { ahead: pagesAhead, behind } = scope();
  return distance >= -behind && distance <= pagesAhead;
}

/** Lower comes first: the current page, then pages ahead, then behind; pages on screen
 * before pages scheduled in the background. */
function priority(job: PageJob): number {
  const distance = ahead(job);
  const order = distance >= 0 ? distance : 100_000 - distance;
  return job.users ? order : 1_000_000 + order;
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

effect(() => {
  if (!preferencesPending()) untracked(schedule);
});

function pump(): void {
  if (stopped || untracked(preferencesPending)) return;
  while (running < pageConcurrency()) {
    let next: PageJob | null = null;
    for (const job of jobs.values())
      if (
        (job.users || job.background) &&
        !job.finished &&
        !job.controller &&
        inScope(job) &&
        untracked(() => engineReady(job.engine))
      )
        if (!next || priority(job) < priority(next)) next = job;
    if (!next) return;
    void run(next);
  }
}

function letters(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0;
}

/** The backend's id for a library document, registering it once. */
export function backendDocument(docId: string): Promise<string> {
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

type ParagraphResult = Awaited<ReturnType<typeof translateParagraph>>;

/** The translations of paragraph continuation groups, shared by the jobs of the pages a group
 * spans so the joined text goes to the service once. */
const groupTranslations = new Map<string, Promise<ParagraphResult>>();

/** Translates one paragraph and records the new version; `force` asks the service again. A
 * paragraph in a continuation `group` of several fragments shows its share of the group's
 * translation. */
async function translateOne(
  job: PageJob,
  documentId: string,
  paragraph: LayoutParagraph,
  signal: AbortSignal,
  force = false,
  group?: ContinuationGroup,
): Promise<void> {
  const profile = requestProfile(job);
  const service = profile.translationService.id;
  const live = requesting(job);
  const ask = (text: string, abort: AbortSignal) =>
    translateParagraph(documentId, text, job.language, abort, {
      sourceLanguage: profile.sourceLanguage,
      translationService: profile.translationService,
      reuseTranslations: profile.reuseTranslations,
      concurrency: profile.concurrency,
      ...(profile.glossary.length ? { glossary: profile.glossary } : {}),
      ...(force ? { forceRetranslation: true } : {}),
      onRequest: live.start,
    });
  try {
    let result: ParagraphResult;
    if (group && group.members.length > 1 && !force) {
      const key = `${profile.key}|${job.language}|${group.id}|${group.text}`;
      let shared = groupTranslations.get(key);
      if (!shared) {
        shared = ask(group.text, new AbortController().signal);
        groupTranslations.set(key, shared);
        shared.catch(() => groupTranslations.delete(key));
      }
      const whole = await shared;
      const position = group.members.findIndex(
        (member) => member.page === job.index + 1 && member.id === paragraph.id,
      );
      const parts = splitParagraphTranslation(
        whole.translation,
        group.members.map((member) => member.text),
      );
      result = { ...whole, translation: (parts[position] ?? '').trim() };
    } else result = await ask(paragraph.text, signal);
    if (result.outcome)
      recordServiceOutcome(result.service || service, {
        status: result.outcome,
        updatedAt: Date.now(),
      });
    const id = paragraph.id;
    const version: ParagraphVersion = {
      translation: result.translation,
      service: result.service || service,
      model: result.model,
      cached: result.cached,
      at: Date.now(),
    };
    job.failed.delete(id);
    job.state.update((state) => {
      const chosen = { ...state.chosen };
      delete chosen[id];
      return {
        ...state,
        translations: { ...state.translations, [id]: result.translation },
        versions: { ...state.versions, [id]: [...(state.versions?.[id] ?? []), version] },
        chosen,
        failed: (state.failed ?? []).filter((other) => other !== id),
      };
    });
    changed(job);
  } catch (error) {
    if (!signal.aborted && error instanceof BackendError && error.status === 502)
      recordServiceOutcome(service, {
        status: 'error',
        updatedAt: Date.now(),
        message: errorMessage(error),
      });
    throw error;
  } finally {
    live.done();
  }
}

async function translateParagraphs(job: PageJob, documentId: string, signal: AbortSignal) {
  const pending = job
    .state()
    .paragraphs.filter(
      (paragraph) =>
        job.state().translations[paragraph.id] === undefined &&
        !job.failed.has(paragraph.id) &&
        translatable(paragraph),
    );
  const prefs = untracked(preferences);
  const continuing = job.engine === 'pdf_inspector' && prefs.paragraphContinuationDetection;
  if (continuing) rememberLayout(job.docId, documentId, job.index, job.state().paragraphs);
  const worker = async () => {
    for (let paragraph = pending.shift(); paragraph; paragraph = pending.shift()) {
      try {
        const group = continuing
          ? await continuationGroup(
              job.docId,
              documentId,
              job.index,
              paragraph.id,
              prefs.jevApiToken.trim(),
            )
          : undefined;
        if (signal.aborted) return;
        await translateOne(job, documentId, paragraph, signal, false, group);
      } catch (error) {
        if (signal.aborted || (error instanceof BackendError && error.status === 404)) throw error;
        job.failed.add(paragraph.id);
        const id = paragraph.id;
        job.state.update((state) => ({ ...state, failed: [...(state.failed ?? []), id] }));
        console.warn(`Page ${job.index + 1}, paragraph ${paragraph.id}: ${errorMessage(error)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: paragraphConcurrency() }, worker));
}

/** The current job of a paragraph's page, if one was made. */
function currentJob(ref: Pick<ParagraphRef, 'docId' | 'index'>): PageJob | undefined {
  for (const job of jobs.values())
    if (job.docId === ref.docId && job.index === ref.index && isCurrent(job)) return job;
  return undefined;
}

/** Asks the service for a new translation of one paragraph, bypassing the cache (paragraph
 * details' Retranslate). The new one shows and joins the paragraph's versions. */
export async function retranslateParagraph(ref: ParagraphRef): Promise<void> {
  const job = currentJob(ref);
  const paragraph = job?.state().paragraphs.find((item) => item.id === ref.id);
  if (!job || !paragraph) throw new Error('The paragraph is not on a translated page.');
  const mark = (on: boolean) =>
    job.state.update((state) => ({
      ...state,
      retranslating: on
        ? [...(state.retranslating ?? []), ref.id]
        : (state.retranslating ?? []).filter((id) => id !== ref.id),
    }));
  mark(true);
  try {
    const documentId = await backendDocument(job.docId);
    await translateOne(job, documentId, paragraph, new AbortController().signal, true);
  } finally {
    mark(false);
  }
}

/** Shows version `version` (an index into `versions[id]`) of a paragraph's translation. */
export function chooseParagraphVersion(ref: ParagraphRef, version: number): void {
  const job = currentJob(ref);
  const versions = job?.state().versions?.[ref.id];
  if (!job || !versions?.[version]) return;
  job.state.update((state) => ({
    ...state,
    translations: { ...state.translations, [ref.id]: versions[version].translation },
    chosen: { ...state.chosen, [ref.id]: version },
  }));
  changed(job);
}

/** Translates a page's failed paragraphs, or the whole page after it failed, again. */
export function retryPage(ref: Pick<ParagraphRef, 'docId' | 'index'>): void {
  const job = currentJob(ref);
  if (!job || job.controller) return;
  job.failed.clear();
  job.finished = false;
  job.retried = false;
  job.state.update((state) => ({ ...state, failed: [], error: undefined }));
  bump();
  schedule();
}

onKernelRetry(() => {
  for (const job of jobs.values())
    if (job.engine !== 'pdf_inspector' && untracked(job.state).error)
      retryPage({ docId: job.docId, index: job.index });
});

/** A new API key does not change what a translation says, so it is not in a job's key; the pages
 * that failed with the old one, or without one, are tried again here. */
let serviceKey: string | undefined;
effect(() => {
  const key = translationProfile().translationService.values?.key;
  const before = serviceKey;
  serviceKey = key;
  if (!key || key === before) return;
  untracked(() => {
    for (const job of jobs.values()) {
      const { error, failed } = job.state();
      if (error || failed?.length) retryPage({ docId: job.docId, index: job.index });
    }
  });
});

/** The paragraphs, translations and versions of a page with the current settings. */
export function pageTranslation(
  ref: Pick<ParagraphRef, 'docId' | 'index'>,
): PageTranslation | undefined {
  return currentJob(ref)?.state();
}

const referencePages = new Map<string, Promise<number | null>>();
/** Whether `job`'s page comes after the start of the reference list (Skip references). */
async function afterReferences(job: PageJob, documentId: string): Promise<boolean> {
  if (!untracked(preferences).skipReferences) return false;
  let start = referencePages.get(job.docId);
  if (!start) {
    start = heightsOf(job.docId).then((heights) =>
      referencesStart(documentId, heights.length, heights.length),
    );
    referencePages.set(job.docId, start);
    start.catch(() => referencePages.delete(job.docId));
  }
  const page = await start.catch(() => null);
  return page !== null && job.index + 1 > page;
}

const languageChecks = new Map<string, Promise<boolean>>();
/** Electron's document language guard: with the setting on, a document whose first pages are
 * already in the target language is not translated automatically. Any failure translates. */
function alreadyInTargetLanguage(job: PageJob): Promise<boolean> {
  const prefs = untracked(preferences);
  if (!prefs.documentLanguageDetection) return Promise.resolve(false);
  const key = `${job.docId}:${job.language}:${prefs.jevApiToken}`;
  let check = languageChecks.get(key);
  if (!check) {
    check = (async () => {
      const heights = await heightsOf(job.docId);
      const samples: string[] = [];
      for (let index = 0; index < Math.min(3, heights.length); index++) {
        const paragraphs = await Pdf.pageParagraphs(job.docId, index);
        samples.push(Array.from(paragraphs.join(' ')).slice(0, 100).join(''));
      }
      const result = await documentLanguage(samples, job.language, prefs.jevApiToken);
      return result.skipAutomaticTranslation;
    })().catch(() => false);
    languageChecks.set(key, check);
  }
  return check;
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
    remoteKernel: untracked(() => remoteKernelFor(engine)),
    advancedOptions: untracked(() => kernelOptions(engine)),
    ...untracked(() =>
      engine === 'pdf_math_fast' && preferences().paragraphContinuationDetection
        ? {
            paragraphContinuationDetection: true,
            jevApiToken: preferences().jevApiToken.trim() || undefined,
          }
        : {},
    ),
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
    const live = requesting(job);
    const timer = setInterval(() => {
      void mathProgress(id, signal).then(
        (progress) => {
          if (!progress || signal.aborted) return;
          const fraction =
            typeof progress.percent === 'number'
              ? progress.percent / 100
              : progress.completed / progress.total;
          if (Number.isFinite(fraction)) {
            job.state.update((state) => ({ ...state, progress: Math.min(1, fraction) }));
            bump();
          }
        },
        () => {},
      );
    }, 500);
    try {
      job.state.update((state) => ({ ...state, progress: 0 }));
      live.start();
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
      live.done();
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
  bump();
  try {
    let documentId = await backendDocument(job.docId);
    if (controller.signal.aborted) return;
    const skipped = (await alreadyInTargetLanguage(job))
      ? 'language'
      : (await afterReferences(job, documentId))
        ? 'references'
        : undefined;
    if (controller.signal.aborted) return;
    if (skipped) {
      job.state.update((state) => ({ ...state, skipped }));
      job.finished = true;
      return;
    }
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
      paragraphs = await withoutWatermarks(job.docId, job.index, paragraphs);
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
    if (job.engine !== 'pdf_inspector') {
      job.state.update((state) => ({ ...state, progress: undefined, error: errorMessage(error) }));
      if (job.finished) reportKernelFailure(job.engine, errorMessage(error), job.docId);
    }
    console.warn(`Page ${job.index + 1} was not translated: ${errorMessage(error)}`);
  } finally {
    job.controller = null;
    running--;
    translatingPages.set(running);
    bump();
    pump();
  }
}

effect(() => {
  showTranslations();
  preferences().translationMode;
  preferences().skipReferences;
  preferences().documentLanguageDetection;
  if (backendState().status === 'ready') untracked(() => void planBackground());
});

/** Translation › Translate All Pages for This Document: every page of the document the reader
 * shows translates in the background, after the pages on screen. */
export function translateAllPages(): void {
  if (!currentDoc) return;
  stopped = false;
  keepAutomatic(true);
  wholeDocuments.add(currentDoc);
  if (!untracked(showTranslations)) showTranslations.set(true);
  void planBackground();
}

/** Translation › Stop All Tasks in Progress: stops every page translating now and in the
 * background, and starts none until translation is asked for again (Translate All Pages,
 * showing translations again, or Resume). */
export function stopAllTasks(): void {
  stopped = true;
  keepAutomatic(false);
  wholeDocuments.clear();
  for (const job of jobs.values()) {
    job.background = false;
    job.controller?.abort();
  }
  bump();
}

/** Saves whether translation runs on its own (Electron's `automatic`), when it changed. */
function keepAutomatic(value: boolean): void {
  if (untracked(preferences).automatic !== value) setPreference('automatic', value);
}

/** Holds the queue at launch when Stop All Tasks held it at the last quit, as Electron restores
 * `automatic` off. Call it once the saved preferences are read. */
export function restoreStoppedTasks(): void {
  if (untracked(preferences).automatic || stopped) return;
  stopped = true;
  bump();
}

/** Whether Stop All Tasks holds the queue. */
export function tasksStopped(): boolean {
  return stopped;
}

/** Starts the queue again after Stop All Tasks. */
export function resumeTasks(): void {
  if (!stopped) return;
  stopped = false;
  keepAutomatic(true);
  for (const job of jobs.values()) if (!job.finished) job.retried = false;
  void planBackground();
  schedule();
}

/** Translation › Force Retranslate: asks the service again for every paragraph of the pages on
 * screen, bypassing the cache; each new translation joins its paragraph's versions. */
export async function forceRetranslateShownPages(): Promise<void> {
  const shown = [...jobs.values()].filter(
    (job) => job.users && job.engine === 'pdf_inspector' && isCurrent(job),
  );
  await Promise.all(
    shown.flatMap((job) =>
      job
        .state()
        .paragraphs.filter(translatable)
        .map((paragraph) =>
          retranslateParagraph({ docId: job.docId, index: job.index, id: paragraph.id }).catch(
            (error: unknown) => console.warn(errorMessage(error)),
          ),
        ),
    ),
  );
}

effect(() => {
  if (showTranslations()) untracked(resumeTasks);
});

/** Electron's recent-document translation snapshot: how many of the document's pages are
 * translated with the current settings, partly translated (some paragraphs failed or are still
 * missing), failed, and with which kernel and language. */
export interface DocumentTranslationStatus {
  totalPages: number;
  completedPages: number;
  partialPages: number;
  failedPages: number;
  engine: EngineId;
  language: string;
  updatedAt: number;
}

/** The snapshot for `docId` from the pages translated this session with the current settings,
 * or `null` before any page of it was. */
export async function documentStatus(docId: string): Promise<DocumentTranslationStatus | null> {
  const current = [...jobs.values()].filter((job) => job.docId === docId && isCurrent(job));
  if (!current.some((job) => job.finished || job.laidOut)) return null;
  const totalPages = (await heightsOf(docId).catch(() => [])).length || current.length;
  let completedPages = 0;
  let partialPages = 0;
  let failedPages = 0;
  for (const job of current) {
    const state = untracked(job.state);
    if (state.skipped) completedPages++;
    else if (state.error) failedPages++;
    else if (job.engine !== 'pdf_inspector') completedPages += state.math ? 1 : 0;
    else {
      const wanted = state.paragraphs.filter(translatable);
      const done = wanted.filter((paragraph) => state.translations[paragraph.id] !== undefined);
      if (job.finished && done.length === wanted.length) completedPages++;
      else if (done.length) partialPages++;
      else if (job.finished && wanted.length) failedPages++;
    }
  }
  return {
    totalPages,
    completedPages,
    partialPages,
    failedPages,
    engine: untracked(activeEngine),
    language: untracked(preferences).targetLanguage,
    updatedAt: Date.now(),
  };
}

/** The documents whose pages changed since `drainChangedDocuments` last ran. */
const changedDocuments = new Set<string>();
onPageTranslation((job) => changedDocuments.add(job.docId));
export function drainChangedDocuments(): string[] {
  const list = [...changedDocuments];
  changedDocuments.clear();
  return list;
}

/** A kernel's pages wait until it is available (Electron settles only once `checkEngine` finds it
 * so); they start as it becomes available, and its unavailability is reported meanwhile. */
effect(() => {
  engineAvailability();
  activeEngine();
  untracked(() => {
    reportUnavailableKernel(currentDoc);
    pump();
  });
});
