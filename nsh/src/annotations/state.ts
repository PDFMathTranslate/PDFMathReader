import { signal, Storage, untracked } from 'nsh';
import { Pdf, UserData } from 'pdf-native';
import type { Box } from './geometry';
import { noteFileHash, recentIdOf } from '../library';
import { errorMessage, saveSharedAnnotations } from '../backend';
import { notice } from '../session';
import { preferences } from '../settings/preferences';
import { fromElectron, fromElectronFile, mergeOwn, toElectron } from '../storage/annotations-file';

/** Toolbar eye button: show or hide highlights and comments. */
export const annotationsVisible = signal(true);
/** Whether the open document has any annotations (the eye button shows only then). */
export const hasAnnotations = signal(false);

export interface AnnotationRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A highlight or a comment on source text or on a translated paragraph
 * drawn over it (as Electron's `origin: 'translation'`), as saved in
 * `<dataDir>/annotations/<docId>.json`. Rects are page points from the top
 * left corner of the page as rendered, one per line. */
export interface Annotation {
  id: string;
  /** Zero-based. */
  page: number;
  kind: 'highlight' | 'comment';
  origin: 'source' | 'translation';
  /** For a translation: the paragraph (`/api/layout` id) and the language it is in. */
  blockId?: number;
  language?: string;
  text: string;
  comment: string;
  color: string;
  rects: AnnotationRect[];
  /** ISO 8601. */
  createdAt: string;
  modifiedAt: string;
  /** Who made it, for one another reader made in the PDF (its `/T`). */
  author?: string;
  /** One another reader made without a date (no `/M`): `createdAt` is when it came in. */
  dateUnknown?: boolean;
  /** The PDF annotation it came from (`<object> <generation> R`), as Electron's `nativeRef`. */
  nativeRef?: string;
  /** Where a note's marker sits, from the PDF annotation's `/Rect`. */
  sourceRect?: AnnotationRect;
}

export const HIGHLIGHT_COLORS = ['#FFFF00', '#00FF00', '#00FFFF', '#FF0000', '#AF52DE'];
/** The open document's annotations, `docId` naming whose they are. */
export const annotations = signal<{ docId: string | null; items: Annotation[] }>({
  docId: null,
  items: [],
});

/** Highlights made in this session whose creation wipe has yet to play. */
export const freshHighlights = new Set<string>();

/** Which translated paragraph a selection or highlight is in. */
export interface TranslationTarget {
  blockId: number;
  language: string;
}

/** A text selection on one page: caret positions in its text, or with
 * `surface: 'translation'` in the translated paragraphs drawn over it. */
export interface TextSelection {
  docId: string;
  page: number;
  anchor: number;
  focus: number;
  surface?: 'translation';
}

export const selection = signal<TextSelection | null>(null);
let readSelection: () => string = () => '';

/** Whether some text is selected (reactive): Edit › Add to Translation Glossary… is on. */
export function hasTextSelection(): boolean {
  const current = selection();
  return !!current && current.anchor !== current.focus;
}

/** The text `selection` covers, as Copy would put it on the clipboard; empty without one. */
export function selectionText(): string {
  return untracked(hasTextSelection) ? readSelection() : '';
}

/** Lets the page that holds the selection say what text it covers. */
export function setSelectionReader(read: () => string): void {
  readSelection = read;
}

/** The floating toolbar: over a fresh selection, or over the highlight
 * `highlightId`. `rects` are page points of the lines it is about. */
export interface ToolbarTarget {
  docId: string;
  page: number;
  rects: Box[];
  text: string;
  highlightId?: string;
  /** A fresh selection in a translated paragraph. */
  translation?: TranslationTarget;
}

export const toolbar = signal<ToolbarTarget | null>(null);
/** The highlight whose comment is being edited, or read. */
export const commentEditor = signal<string | null>(null);
export const commentReader = signal<string | null>(null);
/** Comment text typed but not saved yet, by highlight id. Kept in storage
 * under `COMMENT_DRAFTS_KEY`, so a draft outlives the app (Electron saves a
 * comment as it is typed; here Save keeps it and the draft waits until then). */
export const commentDrafts = new Map<string, string>();
export const COMMENT_DRAFTS_KEY = 'commentDrafts';
const DRAFT_SAVE_DELAY_MS = 300;

let draftsLoading: Promise<void> | null = null;
let draftsTimer: ReturnType<typeof setTimeout> | undefined;
let draftsSaving: Promise<void> = Promise.resolve();
/** The annotation ids last seen in each recent document's sidecar, by its Electron id. */
const KNOWN_KEY = 'shared-annotation-ids';
let known: Record<string, string[]> | null = null;

async function knownIds(recentId: string): Promise<Set<string>> {
  if (!known) {
    const text = await Storage.getItem(KNOWN_KEY).catch(() => null);
    try {
      known = (JSON.parse(text ?? '{}') as Record<string, string[]>) ?? {};
    } catch {
      known = {};
    }
  }
  return new Set(known[recentId]);
}

async function noteKnown(recentId: string, items: readonly { id: string }[]): Promise<void> {
  await knownIds(recentId);
  known![recentId] = items.map((item) => item.id);
  await Storage.setItem(KNOWN_KEY, JSON.stringify(known)).catch(() => undefined);
}

/** What the sidecar of Electron's recent document `recentId` holds (empty without one); `null`,
 * with the reason shown, when it cannot be read. */
async function readSidecar(
  recentId: string,
): Promise<{ items: Annotation[]; nativeRefs: string[] } | null> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(recentId));
    const name = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0'));
    const text = await UserData.read(`annotations/${name.join('')}.json`);
    if (text === null) return { items: [], nativeRefs: [] };
    const file = fromElectronFile(JSON.parse(text));
    return { items: file.annotations as unknown as Annotation[], nativeRefs: file.nativeRefs };
  } catch (error) {
    notice.set(errorMessage(error));
    return null;
  }
}

/** Document `docId`'s annotations: its sidecar's, when it is among Electron's recent documents,
 * with what this app's copy of the PDF brought; else this app's own. */
async function savedAnnotations(docId: string): Promise<Annotation[]> {
  const own = parse(await Pdf.annotations(docId));
  const recentId = untracked(() => recentIdOf(docId));
  const sidecar = recentId ? await readSidecar(recentId) : null;
  if (!recentId || !sidecar) return own;
  const merged = mergeOwn(sidecar.items, own, sidecar.nativeRefs, await knownIds(recentId));
  await noteKnown(recentId, sidecar.items);
  if (JSON.stringify(merged) !== JSON.stringify(own))
    await Pdf.saveAnnotations(docId, JSON.stringify(merged));
  return merged;
}

/** Document `docId`'s annotations as saved, whether it is open or not. */
export async function annotationsOf(docId: string): Promise<Annotation[]> {
  await saving;
  return savedAnnotations(docId);
}

/** Makes `items` document `docId`'s annotations: a device changed them. */
export async function replaceAnnotations(docId: string, items: Annotation[]): Promise<void> {
  await save(docId, await annotationsOf(docId), items);
  if (untracked(annotations).docId !== docId) return;
  annotations.set({ docId, items });
  hasAnnotations.set(items.length > 0);
}

/** Takes over what Electron changed in the open document's annotations, when this app becomes
 * active again and nothing here waits to be saved. */
export async function reloadAnnotations(): Promise<void> {
  const docId = untracked(annotations).docId;
  if (!docId || !untracked(() => recentIdOf(docId))) return;
  await saving;
  const before = untracked(annotations).items;
  const items = await savedAnnotations(docId);
  if (untracked(annotations).docId !== docId || untracked(annotations).items !== before) return;
  if (JSON.stringify(items) === JSON.stringify(before)) return;
  annotations.set({ docId, items });
  hasAnnotations.set(items.length > 0);
}

/** Reads the stored drafts once. Drafts typed before they arrive win. */
export function loadCommentDrafts(): Promise<void> {
  draftsLoading ??= Storage.getItem(COMMENT_DRAFTS_KEY)
    .then((json) => {
      const stored = json ? (JSON.parse(json) as unknown) : null;
      if (!stored || typeof stored !== 'object') return;
      for (const [id, text] of Object.entries(stored))
        if (typeof text === 'string' && !commentDrafts.has(id)) commentDrafts.set(id, text);
    })
    .catch(() => undefined);
  return draftsLoading;
}

function storeDrafts(): void {
  clearTimeout(draftsTimer);
  draftsTimer = setTimeout(() => {
    const json = JSON.stringify(Object.fromEntries(commentDrafts));
    draftsSaving = draftsSaving
      .then(() => loadCommentDrafts())
      .then(() =>
        commentDrafts.size
          ? Storage.setItem(COMMENT_DRAFTS_KEY, json)
          : Storage.removeItem(COMMENT_DRAFTS_KEY),
      )
      .catch(() => undefined);
  }, DRAFT_SAVE_DELAY_MS);
}

/** Keeps `text` as the draft of highlight `id`'s comment; `null` drops it. */
export function setCommentDraft(id: string, text: string | null): void {
  if (text === null) {
    if (!commentDrafts.delete(id)) return;
  } else commentDrafts.set(id, text);
  storeDrafts();
}

/** Resolves once the drafts typed so far are in storage. */
export async function commentDraftsSaved(): Promise<void> {
  if (draftsTimer !== undefined) await new Promise((done) => setTimeout(done, DRAFT_SAVE_DELAY_MS));
  await draftsSaving;
}

let loading: Promise<void> | null = null;
let saving: Promise<void> = Promise.resolve();

function parse(json: string): Annotation[] {
  try {
    const items = JSON.parse(json) as unknown;
    return Array.isArray(items)
      ? (items as Annotation[]).filter(
          (item) => item && typeof item.id === 'string' && Array.isArray(item.rects),
        )
      : [];
  } catch {
    return [];
  }
}

/** Electron's `recoverHighlightedText`: a highlight brought in from the PDF without text of its
 * own takes the page's lines under its boxes, joined by spaces, for the Annotations list. */
async function recoverHighlightedText(docId: string, items: Annotation[]): Promise<void> {
  const missing = items.filter((item) => item.nativeRef && item.kind === 'highlight' && !item.text);
  if (!missing.length) return;
  const recovered = new Map<string, string>();
  for (const page of new Set(missing.map((item) => item.page))) {
    const content = await Pdf.pageText(docId, page).catch(() => null);
    if (!content) continue;
    for (const item of missing.filter((entry) => entry.page === page)) {
      const text = content.lines
        .filter((line) =>
          item.rects.some(
            (rect) =>
              line.x + line.w > rect.x &&
              line.x < rect.x + rect.width &&
              line.y + line.h > rect.y &&
              line.y < rect.y + rect.height,
          ),
        )
        .map((line) => content.text.slice(line.start, line.end).trim())
        .filter(Boolean)
        .join(' ');
      if (text) recovered.set(item.id, text);
    }
  }
  if (!recovered.size || annotations().docId !== docId) return;
  annotations.update((current) => ({
    ...current,
    items: current.items.map((item) =>
      recovered.has(item.id) && !item.text ? { ...item, text: recovered.get(item.id)! } : item,
    ),
  }));
}

/** Loads `docId`'s annotations unless they are the ones loaded. */
export function loadAnnotations(docId: string): Promise<void> {
  if (annotations().docId === docId) return loading ?? Promise.resolve();
  annotations.set({ docId, items: [] });
  hasAnnotations.set(false);
  selection.set(null);
  toolbar.set(null);
  commentEditor.set(null);
  commentReader.set(null);
  const load = Promise.all([savedAnnotations(docId), loadCommentDrafts()])
    .then(([items]) => {
      if (annotations().docId !== docId) return;
      annotations.set({ docId, items });
      hasAnnotations.set(items.length > 0);
      return recoverHighlightedText(docId, items);
    })
    .catch(() => undefined)
    .finally(() => {
      if (loading === load) loading = null;
    });
  loading = load;
  return load;
}

function commit(docId: string, items: Annotation[]) {
  if (annotations().docId !== docId) return;
  const previous = annotations().items;
  annotations.set({ docId, items });
  hasAnnotations.set(items.length > 0);
  saving = saving.then(() => save(docId, previous, items)).catch(showError);
}

const showError = (error: unknown) => notice.set(errorMessage(error));

/** Saves the change from `previous` to `items`: in this app's own store, and through the backend
 * in Electron's when the document is among its recent ones. */
async function save(docId: string, previous: Annotation[], items: Annotation[]): Promise<void> {
  await Pdf.saveAnnotations(docId, JSON.stringify(items));
  const recentId = untracked(() => recentIdOf(docId));
  if (!recentId) return;
  const before = new Map(previous.map((item) => [item.id, item]));
  const shared = await knownIds(recentId);
  const { engine } = untracked(preferences);
  const result = await saveSharedAnnotations({
    recentId,
    upsert: items
      .filter((item) => before.get(item.id) !== item || !shared.has(item.id))
      .map((item) => toElectron(item as unknown as Record<string, unknown>, engine)),
    remove: previous
      .filter((item) => !items.some((each) => each.id === item.id))
      .map((item) => item.id),
    nativeRefs: previous.flatMap((item) => (item.nativeRef ? [item.nativeRef] : [])),
  });
  const saved = result.annotations.map(fromElectron) as unknown as Annotation[];
  await noteKnown(recentId, saved);
  if (result.hash) await noteFileHash(recentId, docId, result.hash);
  if (result.warning) notice.set(result.warning);
}

/** Resolves once every change so far is on disk. */
export function annotationsSaved(): Promise<void> {
  return saving;
}

function newId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function addAnnotation(
  docId: string,
  fields: Pick<Annotation, 'page' | 'text' | 'color' | 'rects'> & Partial<Annotation>,
): Annotation {
  const now = new Date().toISOString();
  const annotation: Annotation = {
    id: newId(),
    kind: 'highlight',
    origin: 'source',
    comment: '',
    createdAt: now,
    modifiedAt: now,
    ...fields,
  };
  freshHighlights.add(annotation.id);
  commit(docId, [...annotations().items, annotation]);
  return annotation;
}

export function updateAnnotation(
  id: string,
  change: Partial<Pick<Annotation, 'color' | 'comment'>>,
) {
  const { docId, items } = annotations();
  if (!docId) return;
  commit(
    docId,
    items.map((item) => {
      if (item.id !== id) return item;
      const next = { ...item, ...change, modifiedAt: new Date().toISOString() };
      next.kind = next.comment.trim() ? 'comment' : 'highlight';
      return next;
    }),
  );
}

export function removeAnnotation(id: string) {
  const { docId, items } = annotations();
  if (!docId) return;
  setCommentDraft(id, null);
  if (toolbar()?.highlightId === id) toolbar.set(null);
  if (commentEditor() === id) commentEditor.set(null);
  if (commentReader() === id) commentReader.set(null);
  commit(
    docId,
    items.filter((item) => item.id !== id),
  );
}

export function findAnnotation(id: string | null | undefined): Annotation | undefined {
  return id ? annotations().items.find((item) => item.id === id) : undefined;
}
