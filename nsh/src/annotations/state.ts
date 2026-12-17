import { signal } from 'nsh';
import { Pdf } from 'pdf-native';
import type { Box } from './geometry';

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

/** A highlight or a comment on source text, as saved in
 * `<dataDir>/annotations/<docId>.json`. Rects are page points from the top
 * left corner of the page as rendered, one per line. */
export interface Annotation {
  id: string;
  /** Zero-based. */
  page: number;
  kind: 'highlight' | 'comment';
  origin: 'source';
  text: string;
  comment: string;
  color: string;
  rects: AnnotationRect[];
  /** ISO 8601. */
  createdAt: string;
  modifiedAt: string;
}

export const HIGHLIGHT_COLORS = ['#FFFF00', '#00FF00', '#00FFFF', '#FF0000', '#AF52DE'];

/** The open document's annotations, `docId` naming whose they are. */
export const annotations = signal<{ docId: string | null; items: Annotation[] }>({
  docId: null,
  items: [],
});

/** Highlights made in this session whose creation wipe has yet to play. */
export const freshHighlights = new Set<string>();

/** A text selection on one page: caret positions in its text. */
export interface TextSelection {
  docId: string;
  page: number;
  anchor: number;
  focus: number;
}

export const selection = signal<TextSelection | null>(null);

/** The floating toolbar: over a fresh selection, or over the highlight
 * `highlightId`. `rects` are page points of the lines it is about. */
export interface ToolbarTarget {
  docId: string;
  page: number;
  rects: Box[];
  text: string;
  highlightId?: string;
}

export const toolbar = signal<ToolbarTarget | null>(null);
/** The highlight whose comment is being edited, or read. */
export const commentEditor = signal<string | null>(null);
export const commentReader = signal<string | null>(null);
/** Comment text typed but not saved yet, by highlight id. */
export const commentDrafts = new Map<string, string>();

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

/** Loads `docId`'s annotations unless they are the ones loaded. */
export function loadAnnotations(docId: string): Promise<void> {
  if (annotations().docId === docId) return loading ?? Promise.resolve();
  annotations.set({ docId, items: [] });
  hasAnnotations.set(false);
  selection.set(null);
  toolbar.set(null);
  commentEditor.set(null);
  commentReader.set(null);
  const load = Pdf.annotations(docId)
    .then((json) => {
      if (annotations().docId !== docId) return;
      const items = parse(json);
      annotations.set({ docId, items });
      hasAnnotations.set(items.length > 0);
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
  annotations.set({ docId, items });
  hasAnnotations.set(items.length > 0);
  const json = JSON.stringify(items);
  saving = saving.then(() => Pdf.saveAnnotations(docId, json)).catch(() => undefined);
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
  commentDrafts.delete(id);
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
