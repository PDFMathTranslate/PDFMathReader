import { validateReadingView, type RecentView } from './recents';

export interface SessionEntry {
  path: string;
  view?: RecentView;
}
export interface SessionFile {
  documents: SessionEntry[];
  last: SessionEntry | null;
}
export interface SessionAccess {
  read(): Promise<string | null>;
  write(text: string): Promise<void>;
}

function entry(value: unknown): SessionEntry | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const item = value as Record<string, unknown>;
  if (typeof item.path !== 'string' || !item.path.startsWith('/')) return null;
  if (item.view === undefined) return { path: item.path };
  try {
    return { path: item.path, view: validateReadingView(item.view) };
  } catch {
    return { path: item.path };
  }
}

export function parseSession(text: string | null): SessionFile | null {
  if (text === null || text.trim() === '') return null;
  const value = JSON.parse(text) as Record<string, unknown>;
  return {
    documents: Array.isArray(value.documents)
      ? value.documents.map(entry).filter((item): item is SessionEntry => item !== null)
      : [],
    last: entry(value.last),
  };
}

export function createDocumentSession(access: SessionAccess) {
  let queue = Promise.resolve();
  const update = (fn: (state: SessionFile) => void, create = false) => {
    const operation = queue.then(async () => {
      const text = await access.read();
      let state = parseSession(text);
      if (!state) {
        if (!create) return;
        state = { documents: [], last: null };
      }
      const before = JSON.stringify(state);
      fn(state);
      const next = JSON.stringify(state);
      if (next !== before) await access.write(next);
    });
    queue = operation.catch(() => {});
    return operation;
  };
  return {
    async restore() {
      return parseSession(await access.read())?.documents ?? [];
    },
    /** The file's documents and last one, in a form two states can be compared by. */
    async snapshot() {
      return JSON.stringify(parseSession(await access.read()));
    },
    /** Saves every open document at once; `last` stays when no document is open. Resolves with
     * the new snapshot. */
    async replace(documents: SessionEntry[], last: SessionEntry | null) {
      let snapshot = '';
      await update((state) => {
        if (!documents.length && state.documents.length) state.last = state.documents.at(-1)!;
        state.documents = documents;
        if (last) state.last = last;
        snapshot = JSON.stringify(state);
      }, true);
      return snapshot;
    },
    open(key: string, value: SessionEntry) {
      return update((state) => {
        state.documents = [...state.documents.filter((item) => item.path !== value.path), value];
        state.last = value;
        void key;
      }, true);
    },
    update(key: string, view: RecentView) {
      return update((state) => {
        const item = state.documents.find((entry) => entry.path === key);
        if (item) {
          item.view = validateReadingView(view);
          if (state.last?.path === key) state.last = item;
        }
      });
    },
    close(key: string) {
      return update((state) => {
        const item = state.documents.find((entry) => entry.path === key);
        if (item) state.last = item;
        state.documents = state.documents.filter((entry) => entry.path !== key);
      });
    },
    saveOnQuit() {
      return update(() => {});
    },
    flush() {
      return queue;
    },
  };
}
