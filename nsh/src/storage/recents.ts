export interface RecentView {
  page: number;
  offsetX: number;
  offsetY: number;
  zoom: number;
  fit: 'width' | 'height' | 'manual';
  direction: 'vertical' | 'horizontal';
  columns: 1 | 2 | 4;
  sidebar: boolean;
  showTranslations: boolean;
  sidebarMode?: 'thumbnails' | 'outline' | 'annotations';
  cropX?: number;
  cropY?: number;
  cropLeft?: number;
  cropRight?: number;
  cropTop?: number;
  cropBottom?: number;
}

export interface TranslationStatus {
  totalPages: number;
  completedPages: number;
  partialPages: number;
  failedPages: number;
  engine: string;
  language: string;
  updatedAt: number;
}

export interface TranslationChoice {
  engine: string;
  service: string;
}

export interface RecentEntry {
  id: string;
  path: string;
  pinned: boolean;
  contentHash?: string;
  thumbnail?: string;
  view?: RecentView;
  translationStatus?: TranslationStatus;
  translation?: TranslationChoice;
  [key: string]: unknown;
}

export interface RecentFileAccess {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
  modified(): Promise<number | null>;
}

const MAX_THUMBNAIL = 200000;
const HASH = /^[a-f\d]{64}$/;
const PNG = /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/;
const ENGINE = new Set(['pdf_inspector', 'pdf_math_fast', 'pdf_math_precise']);
const SERVICE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const CROP = ['cropX', 'cropY', 'cropLeft', 'cropRight', 'cropTop', 'cropBottom'] as const;

const finite = (value: unknown, low: number, high: number) =>
  typeof value === 'number' && Number.isFinite(value) && value >= low && value <= high;
const exact = (value: object, keys: readonly string[]) =>
  Reflect.ownKeys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

export function validateReadingView(value: unknown): RecentView {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid recent document view.');
  const view = value as Record<string, unknown>;
  const keys = [
    'page',
    'offsetX',
    'offsetY',
    'zoom',
    'fit',
    'direction',
    'columns',
    'sidebar',
    'showTranslations',
    ...CROP.filter((key) => Object.hasOwn(view, key)),
    ...(Object.hasOwn(view, 'sidebarMode') ? ['sidebarMode'] : []),
  ];
  if (!exact(view, keys)) throw Error('Invalid recent document view.');
  if (!Number.isInteger(view.page) || (view.page as number) < 1 || (view.page as number) > 1e6)
    throw Error('Invalid recent document view.');
  if (!finite(view.offsetX, -16, 16) || !finite(view.offsetY, -16, 16))
    throw Error('Invalid recent document view.');
  if (!finite(view.zoom, 0.1, 4) || !['width', 'height', 'manual'].includes(view.fit as string))
    throw Error('Invalid recent document view.');
  if (
    !['vertical', 'horizontal'].includes(view.direction as string) ||
    ![1, 2, 4].includes(view.columns as number)
  )
    throw Error('Invalid recent document view.');
  if (typeof view.sidebar !== 'boolean' || typeof view.showTranslations !== 'boolean')
    throw Error('Invalid recent document view.');
  if (
    view.sidebarMode !== undefined &&
    !['thumbnails', 'outline', 'annotations'].includes(view.sidebarMode as string)
  )
    throw Error('Invalid recent document sidebar mode.');
  for (const key of CROP)
    if (view[key] !== undefined && !finite(view[key], 0, 0.8)) throw Error('Invalid page crop.');
  if (
    Number(view.cropLeft ?? 0) + Number(view.cropRight ?? 0) > 0.8 ||
    Number(view.cropTop ?? 0) + Number(view.cropBottom ?? 0) > 0.8
  )
    throw Error('Invalid page crop.');
  return { ...view } as unknown as RecentView;
}

export function validateTranslationStatus(value: unknown): TranslationStatus {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid recent document translation status.');
  const status = value as Record<string, unknown>;
  if (
    !exact(status, [
      'totalPages',
      'completedPages',
      'partialPages',
      'failedPages',
      'engine',
      'language',
      'updatedAt',
    ])
  )
    throw Error('Invalid recent document translation status.');
  const counts = ['totalPages', 'completedPages', 'partialPages', 'failedPages'];
  if (counts.some((key) => !Number.isInteger(status[key]) || (status[key] as number) < 0))
    throw Error('Invalid recent document translation status.');
  if (
    (status.completedPages as number) > (status.totalPages as number) ||
    (status.partialPages as number) > (status.totalPages as number) ||
    (status.failedPages as number) > (status.totalPages as number) ||
    (status.completedPages as number) +
      (status.partialPages as number) +
      (status.failedPages as number) >
      (status.totalPages as number)
  )
    throw Error('Invalid recent document translation status.');
  if (
    !ENGINE.has(status.engine as string) ||
    typeof status.language !== 'string' ||
    status.language.length > 100 ||
    !Number.isFinite(status.updatedAt)
  )
    throw Error('Invalid recent document translation status.');
  return { ...status } as unknown as TranslationStatus;
}

export function validateTranslationChoice(value: unknown): TranslationChoice {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid recent document translation choice.');
  const choice = value as Record<string, unknown>;
  if (!exact(choice, ['engine', 'service']))
    throw Error('Invalid recent document translation choice.');
  if (
    !ENGINE.has(choice.engine as string) ||
    typeof choice.service !== 'string' ||
    !SERVICE.test(choice.service)
  )
    throw Error('Invalid recent document translation choice.');
  return { engine: choice.engine as string, service: choice.service };
}

function normalize(entries: RecentEntry[]): RecentEntry[] {
  return [
    ...entries.filter((entry) => entry.pinned),
    ...entries.filter((entry) => !entry.pinned).slice(0, 10),
  ];
}

function parse(text: string | null): RecentEntry[] {
  if (text === null) return [];
  const value = JSON.parse(text) as unknown;
  if (!Array.isArray(value)) throw Error('recent-documents.json is not an array.');
  return normalize(
    value.flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const entry = raw as Record<string, unknown>;
      if (typeof entry.id !== 'string' || typeof entry.path !== 'string') return [];
      const next = { ...entry, pinned: entry.pinned === true } as RecentEntry;
      if (next.view) {
        try {
          next.view = validateReadingView(next.view);
        } catch {
          delete next.view;
        }
      }
      if (next.translationStatus) {
        try {
          next.translationStatus = validateTranslationStatus(next.translationStatus);
        } catch {
          delete next.translationStatus;
        }
      }
      if (next.translation) {
        try {
          next.translation = validateTranslationChoice(next.translation);
        } catch {
          delete next.translation;
        }
      }
      if (
        next.thumbnail !== undefined &&
        (typeof next.thumbnail !== 'string' ||
          next.thumbnail.length > MAX_THUMBNAIL ||
          !PNG.test(next.thumbnail))
      )
        delete next.thumbnail;
      if (
        next.contentHash !== undefined &&
        (typeof next.contentHash !== 'string' || !HASH.test(next.contentHash))
      )
        delete next.contentHash;
      return [next];
    }),
  );
}

export function createRecents(access: RecentFileAccess) {
  let queue = Promise.resolve();
  const change = (fn: (entries: RecentEntry[]) => void) => {
    const operation = queue.then(async () => {
      const text = await access.read();
      const entries = parse(text);
      const before = JSON.stringify(entries);
      fn(entries);
      const next = JSON.stringify(normalize(entries));
      if (next !== before) await access.write(next);
    });
    queue = operation.catch(() => {});
    return operation;
  };
  return {
    async list() {
      return parse(await access.read());
    },
    async remember(path: string, contentHash?: string) {
      let remembered: RecentEntry | undefined;
      await change((entries) => {
        const samePath = entries.find((entry) => entry.path === path);
        const sameContent = contentHash
          ? entries.find((entry) => entry.contentHash === contentHash)
          : undefined;
        const current = sameContent ?? samePath;
        const unchanged =
          !samePath?.contentHash || !contentHash || samePath.contentHash === contentHash;
        const cached = sameContent ?? (unchanged ? samePath : undefined);
        const entry: RecentEntry = {
          id: current?.id ?? crypto.randomUUID(),
          path,
          pinned: current?.pinned === true,
          ...(contentHash ? { contentHash } : {}),
          ...(cached?.thumbnail !== undefined ? { thumbnail: cached.thumbnail } : {}),
          ...(cached?.view !== undefined ? { view: cached.view } : {}),
          ...(cached?.translationStatus !== undefined
            ? { translationStatus: cached.translationStatus }
            : {}),
          ...(cached?.translation !== undefined ? { translation: cached.translation } : {}),
        };
        remembered = entry;
        entries.splice(
          0,
          entries.length,
          entry,
          ...entries.filter((item) => item.id !== entry.id && item.path !== path),
        );
      });
      return remembered!;
    },
    /** Adds documents the list does not have, after the others; a full list takes none. */
    adopt(
      documents: { path: string; contentHash?: string; pinned?: boolean; view?: RecentView }[],
    ) {
      return change((entries) => {
        for (const { path, contentHash, pinned, view } of documents) {
          const known = entries.some(
            (entry) => entry.path === path || (contentHash && entry.contentHash === contentHash),
          );
          if (known) continue;
          entries.push({
            id: crypto.randomUUID(),
            path,
            pinned: pinned === true,
            ...(contentHash ? { contentHash } : {}),
            ...(view ? { view: validateReadingView(view) } : {}),
          });
        }
      });
    },
    /** Notes that the app itself rewrote the document's file: it is still the same document. */
    setContentHash(id: string, contentHash: string) {
      return change((entries) => {
        const entry = entries.find((item) => item.id === id);
        if (entry && HASH.test(contentHash)) entry.contentHash = contentHash;
      });
    },
    setView(id: string, view: RecentView) {
      validateReadingView(view);
      return change((entries) => {
        const entry = entries.find((item) => item.id === id);
        if (entry) entry.view = view;
      });
    },
    setTranslationStatus(id: string, status: TranslationStatus) {
      validateTranslationStatus(status);
      return change((entries) => {
        const entry = entries.find((item) => item.id === id);
        if (entry) entry.translationStatus = status;
      });
    },
    setTranslation(id: string, translation: TranslationChoice) {
      validateTranslationChoice(translation);
      return change((entries) => {
        const entry = entries.find((item) => item.id === id);
        if (entry) entry.translation = translation;
      });
    },
    setPinned(id: string, pinned: boolean) {
      return change((entries) => {
        const entry = entries.find((item) => item.id === id);
        if (entry) entry.pinned = pinned;
      });
    },
    remove(id: string) {
      return change((entries) => {
        const index = entries.findIndex((item) => item.id === id);
        if (index < 0) throw Error('Document no longer in history.');
        entries.splice(index, 1);
      });
    },
    clear() {
      return change((entries) => {
        entries.splice(0, entries.length, ...entries.filter((item) => item.pinned));
      });
    },
    flush() {
      return queue;
    },
  };
}
