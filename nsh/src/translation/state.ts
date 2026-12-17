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
