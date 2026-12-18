/** Electron annotation sidecar compatibility. NSH pages are zero-based and rects use a rendered
 * top-left viewport; Electron pages are one-based and uses the same top-left rect space in its
 * JSON sidecar. PDF embedding converts this viewport space to PDF crop-box coordinates using the
 * rotation formulas below. Unknown annotation fields and record fields are retained verbatim. */
export type Rect = { x: number; y: number; width: number; height: number };
export type AnnotationFileIO = {
  read: () => Promise<string | null>;
  write: (text: string) => Promise<void>;
};

export function viewportToPDF(rect: Rect, crop: Rect, rotation: 0 | 90 | 180 | 270): Rect {
  const point = (x: number, y: number) =>
    rotation === 90
      ? { x: crop.x + y, y: crop.y + x }
      : rotation === 180
        ? { x: crop.x + crop.width - x, y: crop.y + y }
        : rotation === 270
          ? { x: crop.x + crop.width - y, y: crop.y + crop.height - x }
          : { x: crop.x + x, y: crop.y + crop.height - y };
  const points = [
    point(rect.x, rect.y),
    point(rect.x + rect.width, rect.y),
    point(rect.x, rect.y + rect.height),
    point(rect.x + rect.width, rect.y + rect.height),
  ];
  const x = Math.min(...points.map((p) => p.x)),
    y = Math.min(...points.map((p) => p.y));
  return {
    x,
    y,
    width: Math.max(...points.map((p) => p.x)) - x,
    height: Math.max(...points.map((p) => p.y)) - y,
  };
}

/** An annotation in Electron's form: pages from 1, and the version of a translation it is on
 * (`translationVersion`) in place of the language alone; `engine` is the kernel in use. */
export function toElectron(
  annotation: Record<string, unknown>,
  engine = 'pdf_inspector',
): Record<string, unknown> {
  const { language, ...rest } = annotation;
  const version = rest.translationVersion as { language?: string } | undefined;
  return {
    ...rest,
    page: typeof rest.page === 'number' ? rest.page + 1 : rest.page,
    rects: Array.isArray(rest.rects)
      ? (rest.rects as Rect[]).map((rect) => ({
          ...rect,
          x: Math.max(0, rect.x),
          y: Math.max(0, rect.y),
        }))
      : rest.rects,
    ...(typeof language === 'string' && language && version?.language !== language
      ? { translationVersion: { engine, language } }
      : {}),
  };
}

/** Electron's annotation in this app's form; what only Electron keeps stays on it. */
export function fromElectron(annotation: Record<string, unknown>): Record<string, unknown> {
  const version = annotation.translationVersion as { language?: string } | undefined;
  return {
    ...annotation,
    page: typeof annotation.page === 'number' ? annotation.page - 1 : annotation.page,
    rects: Array.isArray(annotation.rects)
      ? annotation.rects.map((rect) => ({ ...(rect as Record<string, unknown>) }))
      : annotation.rects,
    ...(version?.language ? { language: version.language } : {}),
  };
}

/** The document's annotations from the sidecar and from this app's copy, by Electron's rule for
 * what a PDF brings (`document-import.mjs`): one the sidecar does not have is added unless
 * another reader's original of it was taken over before. `known` are the ids this app saw in the
 * sidecar; those that are gone from it were deleted in Electron. */
export function mergeOwn<T extends { id: string; nativeRef?: string }>(
  shared: T[],
  own: T[],
  nativeRefs: readonly string[],
  known: ReadonlySet<string>,
): T[] {
  const ids = new Set(shared.map((item) => item.id));
  return [
    ...shared,
    ...own.filter(
      (item) =>
        !ids.has(item.id) &&
        !known.has(item.id) &&
        (!item.nativeRef || !nativeRefs.includes(item.nativeRef)),
    ),
  ];
}

export function toElectronFile(
  key: string,
  annotations: Record<string, unknown>[],
  nativeRefs: string[] = [],
): Record<string, unknown> {
  return {
    version: 1,
    key,
    annotations: annotations.map((item) => toElectron(item)),
    nativeRefs,
    updatedAt: new Date().toISOString(),
  };
}

export function fromElectronFile(value: unknown): {
  key?: string;
  annotations: Record<string, unknown>[];
  nativeRefs: string[];
} {
  if (Array.isArray(value))
    return {
      annotations: value.map((item) => fromElectron(item as Record<string, unknown>)),
      nativeRefs: [],
    };
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid annotation file.');
  const record = value as Record<string, unknown>;
  if (!Array.isArray(record.annotations)) throw new Error('Invalid annotation file.');
  return {
    key: typeof record.key === 'string' ? record.key : undefined,
    annotations: record.annotations.map((item) => fromElectron(item as Record<string, unknown>)),
    nativeRefs: Array.isArray(record.nativeRefs)
      ? record.nativeRefs.filter((ref): ref is string => typeof ref === 'string')
      : [],
  };
}

/** Reads a shared sidecar; malformed input throws and is never overwritten. */
export async function load(io: AnnotationFileIO): Promise<ReturnType<typeof fromElectronFile>> {
  const text = await io.read();
  return fromElectronFile(text === null ? [] : JSON.parse(text));
}

/** Serializes a complete Electron-compatible sidecar after a caller has applied an id change. */
export async function save(
  io: AnnotationFileIO,
  key: string,
  annotations: Record<string, unknown>[],
  nativeRefs: string[] = [],
): Promise<void> {
  await io.write(JSON.stringify(toElectronFile(key, annotations, nativeRefs)));
}
