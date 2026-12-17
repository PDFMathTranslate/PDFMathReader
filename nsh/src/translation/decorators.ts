import { signal } from 'nsh';

/** A run of a translated paragraph's text with its own style, drawn as a span inside the
 * paragraph's `<Text>`. Unset fields inherit the paragraph's style. Runs must keep the text:
 * joined, their `text` is the paragraph's, so the layout, fitting and selection still match. */
export interface TextRun {
  text: string;
  fontWeight?: number;
  fontStyle?: 'normal' | 'italic';
  color?: string;
  backgroundColor?: string;
  textDecorationLine?: 'none' | 'underline' | 'line-through';
  textDecorationColor?: string;
  opacity?: number;
}

/** The paragraph a decorator styles: where it is, its source text, the language of `runs`, and
 * whether the runs are the translation (`true`) or the original text drawn in comparison mode. */
export interface ParagraphContext {
  docId: string;
  /** Zero-based page index. */
  page: number;
  paragraphId: number;
  original: string;
  language: string;
  translated: boolean;
  /** The paragraph's font size in view points. */
  fontSize: number;
  /** The paragraph's font size in PDF points (`LayoutParagraph.fontSize`). */
  fontSizePt: number;
  /** The page's body font size in PDF points, as Electron's `topicParagraphBoxes` finds it:
   * the size, rounded to 0.5 pt, with the largest sum of text length × size² over the page's
   * paragraphs; `undefined` when the page has none. */
  bodyFontSizePt: number | undefined;
}

/** Turns a paragraph's runs into new runs. It runs inside a computed: signals it reads (a
 * preference, a classifier's result) restyle the paragraph when they change. */
export type ParagraphDecorator = (runs: TextRun[], context: ParagraphContext) => TextRun[];

interface Entry {
  decorator: ParagraphDecorator;
  order: number;
}

const registered = signal<Entry[]>([]);

/** Adds `decorator` to every translated paragraph the translation layer draws. Decorators run
 * by ascending `order` (0 unless given), each on the previous one's runs. Returns its removal. */
export function registerParagraphDecorator(decorator: ParagraphDecorator, order = 0): () => void {
  const entry = { decorator, order };
  registered.update((list) => [...list, entry].sort((a, b) => a.order - b.order));
  return () => registered.update((list) => list.filter((item) => item !== entry));
}

/** The runs `text` is drawn as: one plain run, passed through the registered decorators. A
 * decorator that throws or returns runs that lose the text is skipped. */
export function decorateParagraph(text: string, context: ParagraphContext): TextRun[] {
  let runs: TextRun[] = [{ text }];
  for (const { decorator } of registered()) {
    try {
      const next = decorator(runs, context);
      if (Array.isArray(next) && next.map((run) => run.text).join('') === text) runs = next;
    } catch (error) {
      console.warn(`A paragraph decorator failed: ${String(error)}`);
    }
  }
  return runs;
}
