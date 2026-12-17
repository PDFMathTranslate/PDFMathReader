import { computed, Picker, signal } from 'nsh';
import { Pdf, type PdfInfo } from 'pdf-native';
import { errorMessage } from './backend';
import { remember } from './library';
import { setCurrentPage } from './translation/scheduler';

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
export const ZOOM_STEP = 0.1;
const MAX_PDF_BYTES = 512 * 1024 * 1024;

export const currentDocument = signal<PdfInfo | null>(null);
export const notice = signal<string | null>(null);
/** View points per PDF point chosen by the user; `null` fits the page width. */
export const zoom = signal<number | null>(null);
/** The page area's width, kept by the reader. */
export const pageAreaWidth = signal(0);
const PAGE_GUTTER = 24;
const PAGE_FRAME = 2;
/** The scale that fits the widest page in the page area, inside its gutters and frame. */
export const fitScale = computed(() => {
  const doc = currentDocument();
  const available = pageAreaWidth() - 2 * PAGE_GUTTER - PAGE_FRAME;
  if (!doc || available <= 0) return 1;
  const widest = Math.max(...doc.pages.map((page) => page.width), 1);
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / widest));
});
export const currentPage = signal(0);
export const sidebarVisible = signal(true);
export const searchOpen = signal(false);
export const settingsOpen = signal(false);

let pageNavigator: ((index: number) => void) | null = null;

export function pageScale(): number {
  return zoom() ?? fitScale();
}

export function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 100) / 100));
}

export function zoomTo(value: number): void {
  zoom.set(clampScale(value));
}

export function zoomBy(delta: number): void {
  zoomTo(pageScale() + delta);
}

export function fitWidth(): void {
  zoom.set(null);
}

/** The reader registers how it scrolls to a page; the sidebar and pager call `goToPage`. */
export function setPageNavigator(navigate: ((index: number) => void) | null): void {
  pageNavigator = navigate;
}

/** Records the page the reader shows and tells the translation scheduler. */
export function showPage(index: number): void {
  if (index === currentPage()) return;
  currentPage.set(index);
  setCurrentPage(index);
}

export function goToPage(index: number): void {
  const doc = currentDocument();
  if (!doc) return;
  const target = Math.min(doc.pages.length - 1, Math.max(0, index));
  showPage(target);
  pageNavigator?.(target);
}

async function show(load: () => Promise<PdfInfo>): Promise<void> {
  try {
    const info = await load();
    await remember(info);
    zoom.set(null);
    currentPage.set(0);
    setCurrentPage(0);
    currentDocument.set(info);
    notice.set(null);
  } catch (error) {
    notice.set(errorMessage(error));
  }
}

export function openFromLibrary(id: string): Promise<void> {
  return show(() => Pdf.open(id));
}

export async function openFromPicker(): Promise<void> {
  const [picked] = await Picker.pickFiles({
    filters: [{ name: 'PDF documents', extensions: ['pdf'] }],
    maxSize: MAX_PDF_BYTES,
  });
  if (!picked) return;
  if (!picked.file) {
    notice.set(`${picked.name} is larger than 512 MB.`);
    return;
  }
  const data = new Uint8Array(await picked.file.arrayBuffer());
  await show(() => Pdf.importBytes(picked.name, data));
}

function pathOf(uri: string): string {
  return uri.startsWith('file:') ? decodeURIComponent(new URL(uri).pathname) : uri;
}

/** Opens the first PDF among dropped files or files the system handed over. */
export async function openPaths(uris: readonly string[]): Promise<void> {
  const path = uris.map(pathOf).find((candidate) => candidate.toLowerCase().endsWith('.pdf'));
  if (!path) {
    if (uris.length) notice.set('Only PDF documents can be opened.');
    return;
  }
  await show(() => Pdf.importPath(path));
}

export function closeDocument(): void {
  currentDocument.set(null);
}
