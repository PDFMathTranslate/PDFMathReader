import process from 'process';
import { signal, Storage } from 'nsh';
import { AlertDialog } from 'nsh/base';
import { Credentials, Keychain, Pdf, UserData } from 'pdf-native';
import { at } from './aids/strings';

export type BackendState =
  | { status: 'starting' }
  | { status: 'ready'; origin: string }
  | { status: 'failed'; message: string };

/** `{ "origin": "http://127.0.0.1:…", "token": "…" }` under this storage key
 * connects to a backend that is already running instead of starting one. */
export const BACKEND_OVERRIDE_KEY = 'backend';
const REQUEST_TIMEOUT_MS = 90_000;

export const backendState = signal<BackendState>({ status: 'starting' });
let token = '';

/** A paragraph's box on the page from `/api/layout`, in PDF points with a
 * top-left origin. */
export interface LayoutParagraph {
  id: number;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  bold: boolean;
  textAlign?: string;
}

/** A response from the backend that was not a success, with its status. */
export class BackendError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function randomToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The Keychain account holding the key the backend encrypts the ChatGPT Subscription account
 * with (as Electron's `safeStorage` key lives in the Keychain). */
const ACCOUNT_KEY_ACCOUNT = 'chatgpt-subscription-storage-key';

/** The key of Electron's account file, base64, when this app shares it; else that key of the
 * app's own, made at first use. Null when the Keychain refuses. */
async function accountStorageKey(): Promise<string | null> {
  try {
    const shared = await Credentials.accountKey();
    if (shared)
      return btoa(
        String.fromCharCode(...(shared.match(/../g) ?? []).map((byte) => parseInt(byte, 16))),
      );
    const kept = await Keychain.get(ACCOUNT_KEY_ACCOUNT);
    if (kept) return kept;
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const key = btoa(String.fromCharCode(...bytes));
    await Keychain.set(ACCOUNT_KEY_ACCOUNT, key);
    return key;
  } catch {
    return null;
  }
}

/** Says that the backend did not start, and why: without it nothing is translated. */
function backendDidNotStart(message: string): void {
  backendState.set({ status: 'failed', message });
  void AlertDialog.show({
    title: at('backendFailed'),
    description: message,
    actions: [{ label: at('companionOk'), id: 'ok' }],
  });
}

/** Starts the Node backend (`backend/serve.mjs`, the packaged app's own or the checkout's), or
 * connects to the one named under `BACKEND_OVERRIDE_KEY`. */
/** The backend process's id once it is started here (not for a backend given by an override),
 * for the developer console's process table. */
export let backendPid: number | null = null;

export async function startBackend(): Promise<void> {
  const saved = await Storage.getItem(BACKEND_OVERRIDE_KEY);
  if (saved) {
    const override = JSON.parse(saved) as { origin: string; token: string };
    token = override.token;
    backendState.set({ status: 'ready', origin: override.origin });
    return;
  }
  if (!process.dataDir) {
    backendState.set({ status: 'failed', message: 'This host gives the app no data directory.' });
    return;
  }
  // Electron's directory: both apps use the same kernels, translations and term corpus.
  let dataDir: string;
  try {
    dataDir = await UserData.prepare();
  } catch (error) {
    backendDidNotStart(errorMessage(error));
    return;
  }
  token = randomToken();
  const stderr: string[] = [];
  try {
    const child = spawnNode([Pdf.backendScript(), '--token', token, '--data-dir', dataDir]);
    backendPid = child.pid;
    void accountStorageKey().then((key) => {
      child.write(key ? `PMR_KEY ${key}\n` : '\n');
    });
    child.on('stdout', (line) => {
      if (!line.startsWith('PMR_READY ')) return;
      const { origin } = JSON.parse(line.slice('PMR_READY '.length)) as { origin: string };
      backendState.set({ status: 'ready', origin });
    });
    child.on('stderr', (line) => {
      stderr.push(line);
      if (stderr.length > 40) stderr.shift();
    });
    child.on('exit', (result) => {
      const detail = result.error ?? stderr.slice(-3).join('\n');
      const message = detail || `The backend exited (${result.code ?? result.signal}).`;
      if (backendState().status === 'starting') backendDidNotStart(message);
      else backendState.set({ status: 'failed', message });
    });
  } catch (error) {
    backendDidNotStart(errorMessage(error));
  }
}

/** Where Node usually lives when the app is launched from Finder or the Dock, whose `PATH`
 * (`/usr/bin:/bin:/usr/sbin:/sbin`) holds no Node; each is granted in nsh.json. */
const NODE_FALLBACKS = ['/opt/homebrew/bin/node', '/usr/local/bin/node'];

/** Starts the packaged app's own Node; in a checkout, Node from `PATH`, or from the usual install
 * locations when `PATH` has none. */
export function spawnNode(args: string[]): ReturnType<typeof process.spawn> {
  Pdf.usePackagedNode();
  for (const command of ['node', ...NODE_FALLBACKS]) {
    try {
      return process.spawn(command, args, { lines: true, stdin: 'pipe' });
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
    }
  }
  throw new Error('Node.js was not found. Install Node.js 22 or later, then open the app again.');
}

/** Sends one request (POST unless `method` says otherwise) to the backend.
 * Resolves with the response, or `null` for 204; rejects with a
 * `BackendError` for other failures. `signal` aborts it; it gives up by
 * itself after `timeoutMs` (90 seconds unless given). NSH's `fetch` drops a
 * request that hears nothing for 60 seconds, so `x-report-processing` asks the
 * backend for `102 Processing` responses while it works. */
async function request(
  path: string,
  init: {
    method?: 'GET' | 'POST';
    body?: string | Uint8Array;
    headers?: Record<string, string>;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<Response | null> {
  const state = backendState();
  if (state.status !== 'ready')
    throw new Error(state.status === 'failed' ? state.message : 'The backend is still starting.');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) abort();
  init.signal?.addEventListener('abort', abort);
  const timeout = init.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetch(`${state.origin}${path}`, {
      method: init.method ?? 'POST',
      headers: {
        'content-type': 'application/json',
        ...init.headers,
        'x-preview-token': token,
        'x-report-processing': '1',
      },
      body: init.body,
      signal: controller.signal,
    });
    if (response.status === 204) return null;
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new BackendError(
        body?.error ?? `The backend answered ${response.status}.`,
        response.status,
      );
    }
    return response;
  } catch (error) {
    if (controller.signal.aborted && !init.signal?.aborted)
      throw new Error(`${path} did not answer within ${Math.round(timeout / 1000)} seconds.`);
    throw error;
  } finally {
    clearTimeout(timer);
    init.signal?.removeEventListener('abort', abort);
  }
}

/** Registers a PDF with the backend (`/api/documents`) and resolves with
 * the backend's id for it. */
export async function registerDocument(data: Uint8Array, signal?: AbortSignal): Promise<string> {
  const response = await request('/api/documents', {
    body: data,
    headers: { 'content-type': 'application/pdf' },
    signal,
  });
  const body = (await response?.json()) as { id?: string } | undefined;
  if (!body?.id) throw new Error('The backend did not return a document id.');
  return body.id;
}

/** The paragraph boxes of a page (`/api/layout`, engine pdf-inspector).
 * `page` is one-based; `height` is the page's height in points. */
export async function pageLayout(
  documentId: string,
  page: number,
  height: number,
  signal?: AbortSignal,
): Promise<LayoutParagraph[]> {
  const response = await request('/api/layout', {
    body: JSON.stringify({ documentId, page, height }),
    signal,
  });
  const body = (await response?.json()) as { paragraphs?: LayoutParagraph[] } | undefined;
  return body?.paragraphs ?? [];
}

/** What `/api/translate` takes besides the text and the target language:
 * the source language, the service (`{ id, values }`; the backend picks one
 * without it), whether translations made by other services may be reused,
 * and the service's parallelism (1 to 12). */
export interface TranslateOptions {
  sourceLanguage?: string;
  translationService?: { id: string; values?: Record<string, string> };
  reuseTranslations?: boolean;
  concurrency?: number;
  /** Glossary terms the service must translate as given (`shared/translation/glossary.mjs`). */
  glossary?: { source: string; target: string }[];
  /** Ask the service again even when the cache has the paragraph; the new one replaces it. */
  forceRetranslation?: boolean;
  /** Called when the cache had no translation and the service is asked (Electron's
   * `translationActivity = 'translating'`); not sent. */
  onRequest?: () => void;
}

/** A paragraph's translation and where it came from: the backend's model, whether the cache
 * answered, the service (`X-Translation-Service`) and, after a call to the service, whether it
 * succeeded (`X-Translation-Outcome`). */
export interface ParagraphTranslation {
  translation: string;
  model: string;
  cached: boolean;
  service: string;
  outcome: 'success' | 'error' | null;
}

/** Translates one paragraph (`/api/translate`): from the backend's cache
 * when it has it, otherwise from the translation service. */
export async function translateText(
  documentId: string,
  text: string,
  language: string,
  signal?: AbortSignal,
  options: TranslateOptions = {},
): Promise<string> {
  return (await translateParagraph(documentId, text, language, signal, options)).translation;
}

/** `translateText` with the translation's provenance. A forced retranslation skips the cache
 * lookup. A failure of the service rejects with a `BackendError` whose `outcome` is `error`. */
export async function translateParagraph(
  documentId: string,
  text: string,
  language: string,
  signal?: AbortSignal,
  options: TranslateOptions = {},
): Promise<ParagraphTranslation> {
  const { onRequest, ...sent } = options;
  for (const cacheOnly of options.forceRetranslation ? [false] : [true, false]) {
    if (!cacheOnly) onRequest?.();
    const response = await request('/api/translate', {
      body: JSON.stringify({ ...sent, documentId, text, language, cacheOnly }),
      signal,
    });
    if (!response) continue;
    const body = (await response.json()) as {
      translation?: string;
      model?: string;
      cached?: boolean;
    };
    const outcome = response.headers.get('x-translation-outcome');
    if (typeof body.translation === 'string')
      return {
        translation: body.translation,
        model: body.model ?? '',
        cached: body.cached === true,
        service: response.headers.get('x-translation-service') ?? '',
        outcome: outcome === 'success' || outcome === 'error' ? outcome : null,
      };
    break;
  }
  throw new Error('No translation came back.');
}

/** A kernel and language whose translations the backend keeps for a document, and the service
 * that made them when it is known (`/api/documents/:id/translation-versions`, newest first). */
export interface TranslationVersion {
  engine: EngineId;
  language: string;
  service?: string;
  updatedAt?: number;
}

export async function translationVersions(documentId: string): Promise<TranslationVersion[]> {
  const body = await getJson<{ versions?: TranslationVersion[] }>(
    `/api/documents/${encodeURIComponent(documentId)}/translation-versions`,
  );
  return Array.isArray(body.versions) ? body.versions : [];
}

/** The one-based page where the document's reference list starts, searched up to `page`, or
 * `null` when there is none (`/api/references-start`). */
export async function referencesStart(
  documentId: string,
  page: number,
  pageCount: number,
  signal?: AbortSignal,
): Promise<number | null> {
  const response = await request('/api/references-start', {
    body: JSON.stringify({ documentId, page, pageCount }),
    signal,
  });
  const body = (await response?.json()) as { page?: number | null } | undefined;
  return typeof body?.page === 'number' ? body.page : null;
}

/** Whether the document is already in the target language (`/api/document-language`): samples
 * of its first pages go to the Typesafe classifier with `token` (or the backend's own key). */
export async function documentLanguage(
  samples: string[],
  targetLanguage: string,
  token: string,
  signal?: AbortSignal,
): Promise<{ skipAutomaticTranslation: boolean; status: string }> {
  const response = await request('/api/document-language', {
    body: JSON.stringify({ samples, targetLanguage, ...(token ? { token } : {}) }),
    signal,
    timeoutMs: 8_000,
  });
  const body = (await response?.json()) as
    { skipAutomaticTranslation?: boolean; status?: string } | undefined;
  return {
    skipAutomaticTranslation: body?.skipAutomaticTranslation === true,
    status: body?.status ?? 'unknown',
  };
}

/** The models an OpenAI-compatible service lists at `baseUrl` (`/api/providers/models`). */
export async function providerModels(baseUrl: string, apiKey: string): Promise<string[]> {
  const body = await postJson<{ models?: (string | { id?: string })[] }>(
    '/api/providers/models',
    { baseUrl, apiKey },
    20_000,
  );
  return (body.models ?? [])
    .map((model) => (typeof model === 'string' ? model : (model?.id ?? '')))
    .filter(Boolean);
}

/** The translation kernels: `pdf_inspector` in Node, and the Python kernels
 * Fast (`pdf_math_fast`, pdf2zh) and Precise (`pdf_math_precise`,
 * pdf2zh-next) that uv installs. */
export type EngineId = 'pdf_inspector' | 'pdf_math_fast' | 'pdf_math_precise';

/** One kernel as `/api/engines` reports it: `available` when it can
 * translate now, else `reason` says why. */
export interface EngineState {
  id: EngineId;
  label: string;
  installed: boolean;
  available: boolean;
  version?: string;
  reason?: string;
}

/** `/api/engines`: whether uv is there (the Python kernels need it to
 * install) and each kernel's state. */
export interface EnginesReport {
  uv: { available: boolean; path?: string; version?: string | null; message?: string };
  engines: EngineState[];
}

export async function getJson<T>(
  path: string,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<T> {
  const response = await request(path, { method: 'GET', signal, timeoutMs });
  if (!response) throw new Error(`${path} answered without content.`);
  return (await response.json()) as T;
}

export async function postJson<T>(path: string, body: unknown, timeoutMs: number): Promise<T> {
  const response = await request(path, { body: JSON.stringify(body), timeoutMs });
  if (!response) throw new Error(`${path} answered without content.`);
  return (await response.json()) as T;
}

/** `/api/paragraph-continuation`: whether `after` continues the paragraph `before` ends
 * (across a page or a column), as the classifier judges with the user's Typesafe token, or
 * the server's own when `token` is empty. Anything but a classified `combine` is `false`. */
export async function paragraphContinuation(
  before: string,
  after: string,
  token: string,
): Promise<boolean> {
  const result = await postJson<{ status?: string; combine?: boolean }>(
    '/api/paragraph-continuation',
    { before, after, token },
    6000,
  ).catch(() => null);
  return result?.status === 'classified' && result.combine === true;
}

/** POSTs raw bytes (`contentType`, e.g. `image/png` for `/api/formula-ocr/recognize`) and
 * resolves with the JSON answer. `signal` cancels the request. */
export async function postBytes<T>(
  path: string,
  body: Uint8Array,
  contentType: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  const response = await request(path, {
    body,
    headers: { 'content-type': contentType },
    timeoutMs,
    signal,
  });
  if (!response) throw new Error(`${path} answered without content.`);
  return (await response.json()) as T;
}

/** What `/api/annotations/save` and `/replace` leave: the document's annotations in Electron's
 * form, its file's SHA-256, and why the file itself could not be rewritten, if so. */
export interface SharedAnnotations {
  annotations: Record<string, unknown>[];
  nativeRefs: string[];
  hash: string | null;
  warning?: string;
}

/** Resolves once the backend started or failed to, or after a minute. */
async function backendSettled(): Promise<void> {
  for (let tries = 0; tries < 600 && backendState().status === 'starting'; tries += 1)
    await new Promise((done) => setTimeout(done, 100));
}

/** Changes the annotations of one of Electron's recent documents, in its sidecar and its file. */
export async function saveSharedAnnotations(change: {
  recentId: string;
  upsert: Record<string, unknown>[];
  remove: string[];
  nativeRefs: string[];
}): Promise<SharedAnnotations> {
  await backendSettled();
  return postJson<SharedAnnotations>('/api/annotations/save', change, 120_000);
}

/** Makes `file` (this app's copy after a page edit) the document's file, with `annotations`. */
export async function replaceSharedDocument(change: {
  recentId: string;
  file: string;
  annotations: Record<string, unknown>[];
}): Promise<SharedAnnotations> {
  await backendSettled();
  return postJson<SharedAnnotations>('/api/annotations/replace', change, 120_000);
}

/** The kernels' states (`GET /api/engines`). */
export function fetchEngines(signal?: AbortSignal): Promise<EnginesReport> {
  return getJson<EnginesReport>('/api/engines', signal);
}

/** Installs uv into the backend's engines directory (`/api/runtime/uv/install`). */
export function installUvRuntime(): Promise<EnginesReport['uv']> {
  return postJson('/api/runtime/uv/install', {}, 10 * 60_000);
}

/** Installs a Python kernel with uv (`/api/engines/:id/install`); resolves
 * with its state afterwards. Takes minutes on a first install. */
export function installEngineRuntime(
  id: EngineId,
  options: { reinstall?: boolean; source?: 'release' | 'git' } = {},
): Promise<EngineState> {
  return postJson(`/api/engines/${id}/install`, options, 65 * 60_000);
}

/** A field of a kernel's translation service, as `/api/engines/:id/services`
 * lists it. */
export interface ServiceField {
  id: string;
  label?: string;
  secret?: boolean;
  required?: boolean;
}

/** The services a kernel offers and their fields. */
export function engineServices(
  id: EngineId,
): Promise<{ services: { id: string; fields?: ServiceField[] }[] }> {
  return getJson(`/api/engines/${id}/services`, undefined, 60_000);
}

/** One of a Python kernel's advanced options as `/api/engines/:id/advanced` describes it. */
export interface KernelOption {
  id: string;
  label?: string;
  type: 'boolean' | 'number' | 'string';
  default?: string | number | boolean;
  help?: string;
  choices?: (string | number)[];
  integer?: boolean;
  min?: number;
  max?: number;
}

/** A kernel's advanced options (`/api/engines/:id/advanced`): `pending` while the kernel still
 * reports them, `reason` when it cannot. */
export function engineAdvancedOptions(
  id: EngineId,
  signal?: AbortSignal,
): Promise<{ options?: KernelOption[]; pending?: boolean; reason?: string }> {
  return getJson(`/api/engines/${id}/advanced`, signal, 60_000);
}

/** A page a Python kernel translated (`/api/math-page`): a one-page PDF with
 * the translation typeset in place of the original text, and the key of its
 * paragraph layout. */
export interface MathPage {
  pdf: Uint8Array;
  layoutKey: string;
  cached: boolean;
  model: string;
}

/** What `/api/math-page` takes besides the page and the language. */
export interface MathPageOptions {
  sourceLanguage?: string;
  translationService?: { id: string; values?: Record<string, string> };
  reuseTranslations?: boolean;
  threads?: number;
  pageLimit?: number;
  /** Answer only from the cache: `null` when the page is not there. */
  cacheOnly?: boolean;
  /** An id (16 to 80 letters, digits, `-`) to poll `mathProgress` with. */
  progressId?: string;
  /** The remote Precise kernel (Settings › Experimental), used while its health check passes. */
  remoteKernel?: { url: string; service: string };
  /** The kernel's advanced options the user changed (Settings › Kernel options). */
  advancedOptions?: Record<string, string | number | boolean>;
  /** Fast joins paragraph fragments Jev confirms as continuations before typesetting. */
  paragraphContinuationDetection?: boolean;
  /** The Jev token for that check; empty uses the backend's own key. */
  jevApiToken?: string;
}

/** Translates page `page` (one-based) of a registered document with a
 * Python kernel. Resolves with `null` when `cacheOnly` found nothing. A
 * first page can take minutes (models load), so it waits up to 15 minutes. */
export async function mathPage(
  documentId: string,
  engine: Exclude<EngineId, 'pdf_inspector'>,
  page: number,
  language: string,
  options: MathPageOptions = {},
  signal?: AbortSignal,
): Promise<MathPage | null> {
  const { threads = 4, pageLimit = 2, ...body } = options;
  const query = new URLSearchParams({
    engine,
    page: String(page),
    language,
    threads: String(threads),
    pageLimit: String(pageLimit),
  });
  const response = await request(`/api/math-page?${query}`, {
    body: JSON.stringify({ ...body, documentId }),
    signal,
    timeoutMs: 15 * 60_000,
  });
  if (!response) return null;
  const layoutKey = response.headers.get('x-layout-key');
  if (!layoutKey) throw new Error('The kernel answered without a layout key.');
  return {
    pdf: new Uint8Array(await response.arrayBuffer()),
    layoutKey,
    cached: response.headers.get('x-translation-cache') === 'hit',
    model: response.headers.get('x-translation-model') ?? '',
  };
}

/** A box in PDF points with a top-left origin. */
export interface PointBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A paragraph of a translated page (`/api/math-layout/:key`): the source
 * text and its box, and the translation and the box it was typeset in
 * (Fast gives one; Precise keeps the source box). */
export interface MathParagraph {
  id: string;
  page: number;
  text: string;
  translation?: string;
  sourceBox: PointBox;
  translatedBox?: PointBox;
  fontSize?: number;
}

/** The paragraphs of a page `mathPage` translated. */
export async function mathLayout(key: string, signal?: AbortSignal): Promise<MathParagraph[]> {
  const body = await getJson<{ paragraphs?: MathParagraph[] }>(
    `/api/math-layout/${encodeURIComponent(key)}`,
    signal,
  );
  return body.paragraphs ?? [];
}

/** A kernel's progress on a page: its stage, `completed` of `total` steps
 * and, when it knows, `percent` (0 to 100). */
export interface KernelProgress {
  stage: string;
  completed: number;
  total: number;
  percent: number | null;
}

/** How far the kernel is with the page `progressId` names, or `null` before
 * it reports (`/api/math-progress/:id`). */
export async function mathProgress(
  progressId: string,
  signal?: AbortSignal,
): Promise<KernelProgress | null> {
  const response = await request(`/api/math-progress/${progressId}`, { method: 'GET', signal });
  return response ? ((await response.json()) as KernelProgress) : null;
}

/** The backend's translation cache (`GET /api/cache`): its size, its limit in MB (`null`: no
 * limit) and the documents it keeps translations of. */
export interface CacheStats {
  bytes: number;
  limitMB: number | null;
  documents?: {
    id: string;
    name?: string;
    bytes: number;
    versions?: { engine?: string; language?: string; service?: string }[];
  }[];
}

export function cacheStats(): Promise<CacheStats> {
  return getJson<CacheStats>('/api/cache');
}

/** Sets the cache's limit in MB, or removes it (`null`). */
export function setCacheLimit(
  limitMB: number | null,
): Promise<{ bytes: number; limitMB: number | null }> {
  return postJson('/api/cache/limit', { limitMB }, 60_000);
}

/** Empties the cache. Rejects with a `BackendError` of status 409 while translations use it. */
export function clearCache(): Promise<{ bytes: number; limitMB: number | null }> {
  return postJson('/api/cache/clear', {}, 120_000);
}

/** Removes one document's cached translations (409 while it is in use). */
export function clearDocumentCache(id: string): Promise<CacheStats> {
  return postJson('/api/cache/document/clear', { id }, 120_000);
}

/** Connects to a backend already running at `origin` with `token`, for this launch only
 * (`BACKEND_OVERRIDE_KEY` persists one instead). */
export function connectBackend(origin: string, backendToken: string): void {
  token = backendToken;
  backendState.set({ status: 'ready', origin });
}

/** A ChatGPT Subscription account (Electron's `chatgptSubscription:status`). */
export interface ChatGPTAccount {
  clientId: string;
  email: string;
  subject: string;
  signedIn: boolean;
}

/** The ChatGPT Subscription sign-in state: the accounts, the active one, whether a sign-in is
 * waiting for the browser (with the page it opened), and the last error. */
export interface ChatGPTStatus {
  available: boolean;
  signedIn: boolean;
  accounts: ChatGPTAccount[];
  activeClientId: string | null;
  pending: boolean;
  storageAvailable: boolean;
  error: string;
  authUrl?: string | null;
  lastError?: string;
  url?: string | null;
}

export function chatGPTStatus(): Promise<ChatGPTStatus> {
  return getJson<ChatGPTStatus>('/api/chatgpt-subscription/status');
}

/** Starts signing in (a new account with `clientId` `''`, the given one to reauthorize, the
 * active one without); resolves with the authorization page to open in the browser (`url`). */
export function chatGPTSignIn(clientId?: string): Promise<ChatGPTStatus> {
  return postJson<ChatGPTStatus>(
    '/api/chatgpt-subscription/sign-in',
    clientId === undefined ? {} : { clientId },
    60_000,
  );
}

export function chatGPTCancel(): Promise<ChatGPTStatus> {
  return postJson<ChatGPTStatus>('/api/chatgpt-subscription/cancel', {}, 30_000);
}

export function chatGPTSelect(clientId: string): Promise<ChatGPTStatus> {
  return postJson<ChatGPTStatus>('/api/chatgpt-subscription/select', { clientId }, 30_000);
}

/** A model the ChatGPT Subscription account can use. */
export interface ChatGPTModel {
  slug: string;
  display_name?: string;
}

export function chatGPTModels(): Promise<ChatGPTModel[]> {
  return getJson<ChatGPTModel[]>('/api/chatgpt-subscription/models');
}

export function chatGPTSignOut(clientId: string): Promise<ChatGPTStatus> {
  return postJson<ChatGPTStatus>('/api/chatgpt-subscription/sign-out', { clientId }, 30_000);
}
