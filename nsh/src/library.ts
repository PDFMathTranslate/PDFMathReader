import { signal, Storage } from 'nsh';
import type { PdfInfo } from 'pdf-native';

export interface LibraryEntry {
  id: string;
  title: string;
  pageCount: number;
  openedAt: number;
}

const KEY = 'library';
const LIMIT = 50;

export const library = signal<LibraryEntry[]>([]);

async function save(entries: LibraryEntry[]): Promise<void> {
  library.set(entries);
  await Storage.setItem(KEY, JSON.stringify(entries));
}

export async function loadLibrary(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  library.set(saved ? (JSON.parse(saved) as LibraryEntry[]) : []);
}

export async function remember(info: PdfInfo): Promise<void> {
  const entry = {
    id: info.id,
    title: info.title,
    pageCount: info.pages.length,
    openedAt: Date.now(),
  };
  await save([entry, ...library().filter((other) => other.id !== info.id)].slice(0, LIMIT));
}

export async function forget(id: string): Promise<void> {
  await save(library().filter((entry) => entry.id !== id));
}
