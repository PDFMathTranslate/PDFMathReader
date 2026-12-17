import { signal, type Signal } from 'nsh';

/** Show translated (true) or original (false) text; toolbar ⌘R. */
export const showTranslations = signal(true);
/** Pages being translated right now, for the toolbar's progress ring. */
export const translatingPages = signal(0);

/** A box in page points, top-left origin. */
export interface ShownBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A translated paragraph as it is drawn over its page: its text, the
 * opaque cover hiding the original, each laid-out line (its text and box)
 * and the font, sizes in page points. The annotation layer selects it. */
export interface ShownParagraph {
  id: number;
  language: string;
  text: string;
  cover: ShownBox;
  lines: { text: string; box: ShownBox }[];
  fontSize: number;
  fontWeight: number;
}

const shown = new Map<string, Signal<ShownParagraph[]>>();

/** The translated paragraphs drawn over page `index` of `docId` now, in
 * reading order. */
export function shownParagraphs(docId: string, index: number): Signal<ShownParagraph[]> {
  const key = `${docId}:${index}`;
  let list = shown.get(key);
  if (!list) {
    list = signal<ShownParagraph[]>([]);
    shown.set(key, list);
  }
  return list;
}

/** Records how paragraph `id` is drawn on a page, or (`null`) that it is not. */
export function setShownParagraph(
  docId: string,
  index: number,
  id: number,
  paragraph: ShownParagraph | null,
): void {
  const list = shownParagraphs(docId, index);
  const others = list().filter((item) => item.id !== id);
  if (!paragraph && others.length === list().length) return;
  list.set(paragraph ? [...others, paragraph].sort((a, b) => a.id - b.id) : others);
}

/** Identifies a paragraph of the layout route on a page. */
export interface ParagraphRef {
  docId: string;
  /** Zero-based page index. */
  index: number;
  id: number;
}

export function paragraphKey(ref: ParagraphRef): string {
  return `${ref.docId}:${ref.index}:${ref.id}`;
}

/** Paragraphs that comparison mode shows the other way round from the toolbar's choice
 * (Electron's per-block `translated`). Showing or hiding translations, or leaving comparison
 * mode, resets them. */
export const flippedParagraphs = signal<ReadonlySet<string>>(new Set());

/** Comparison mode's click: shows the paragraph's original if it shows its translation, and
 * the other way round. */
export function toggleParagraph(ref: ParagraphRef): void {
  const key = paragraphKey(ref);
  flippedParagraphs.update((set) => {
    const next = new Set(set);
    if (!next.delete(key)) next.add(key);
    return next;
  });
}

/** One translation a paragraph had: its text, the service and model that made it, whether
 * the cache answered and when it came. */
export interface ParagraphVersion {
  translation: string;
  service: string;
  model: string;
  cached: boolean;
  at: number;
}

/** A translated paragraph as the details popover and ⌘C see it. */
export interface ParagraphDetail extends ParagraphRef {
  original: string;
  translation: string;
  language: string;
  /** Whether it shows its translation (`false`: comparison mode shows the original). */
  translated: boolean;
  /** Where the popover points, in window coordinates when known. */
  anchor?: { x: number; y: number };
}

/** The paragraph under the pointer in comparison mode; ⌘C copies it. */
export const hoveredParagraph = signal<ParagraphDetail | null>(null);
/** The Fast or Precise block under the pointer in comparison mode (`key` in
 * `flippedParagraphs`, its original `text` and its `translation`); ⌘C copies it. */
export const hoveredMathBlock = signal<{ key: string; text: string; translation: string } | null>(
  null,
);
/** The paragraph whose details popover is open (Electron's `selectedParagraph`). */
export const selectedParagraph = signal<ParagraphDetail | null>(null);

/** How a translation service answered last (Electron's `translationServiceHistory`): `success`
 * or `error` after a call to it, with the time. */
export interface ServiceOutcome {
  status: 'success' | 'error';
  updatedAt: number;
  message?: string;
}

export const serviceHistory = signal<Record<string, ServiceOutcome>>({});

export function recordServiceOutcome(service: string, outcome: ServiceOutcome): void {
  if (!service) return;
  serviceHistory.update((history) => ({ ...history, [service]: outcome }));
}
