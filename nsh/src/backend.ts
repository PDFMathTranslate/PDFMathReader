import process from 'process';
import { signal, Storage } from 'nsh';
import { Pdf } from 'pdf-native';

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

/** Starts the checkout's Node backend (`backend/serve.mjs`), or connects to
 * the one named under `BACKEND_OVERRIDE_KEY`. */
export async function startBackend(): Promise<void> {
  const saved = await Storage.getItem(BACKEND_OVERRIDE_KEY);
  if (saved) {
    const override = JSON.parse(saved) as { origin: string; token: string };
    token = override.token;
    backendState.set({ status: 'ready', origin: override.origin });
    return;
  }
  const dataDir = process.dataDir;
  if (!dataDir) {
    backendState.set({ status: 'failed', message: 'This host gives the app no data directory.' });
    return;
  }
  token = randomToken();
  const stderr: string[] = [];
  try {
    const child = process.spawn(
      'node',
      [Pdf.backendScript(), '--token', token, '--data-dir', dataDir],
      { lines: true, stdin: 'pipe' },
    );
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
      backendState.set({
        status: 'failed',
        message: detail || `The backend exited (${result.code ?? result.signal}).`,
      });
    });
  } catch (error) {
    backendState.set({ status: 'failed', message: `Could not start Node: ${errorMessage(error)}` });
  }
}

/** Sends one POST to the backend. Resolves with the response, or `null` for
 * 204; rejects with a `BackendError` for other failures. `signal` aborts it;
 * it gives up by itself after 90 seconds. */
async function request(
  path: string,
  init: { body: string | Uint8Array; headers?: Record<string, string>; signal?: AbortSignal },
): Promise<Response | null> {
  const state = backendState();
  if (state.status !== 'ready')
    throw new Error(state.status === 'failed' ? state.message : 'The backend is still starting.');
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) abort();
  init.signal?.addEventListener('abort', abort);
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(`${state.origin}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...init.headers, 'x-preview-token': token },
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
      throw new Error(`${path} did not answer within 90 seconds.`);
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
  for (const cacheOnly of [true, false]) {
    const response = await request('/api/translate', {
      body: JSON.stringify({ ...options, documentId, text, language, cacheOnly }),
      signal,
    });
    if (!response) continue;
    const body = (await response.json()) as { translation?: string };
    if (typeof body.translation === 'string') return body.translation;
    break;
  }
  throw new Error('No translation came back.');
}
