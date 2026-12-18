import { signal, type Signal, untracked } from 'nsh';
import { backendState, type LayoutParagraph, pageLayout } from '../backend';
import { backendDocument } from '../translation/scheduler';
import { withoutWatermarks } from './watermark';

/** Pages' layouts read for their own sake, by `docId:index:height`. */
const layouts = new Map<string, Signal<LayoutParagraph[] | null>>();

async function load(
  target: Signal<LayoutParagraph[] | null>,
  docId: string,
  index: number,
  heightPt: number,
) {
  try {
    const paragraphs = await pageLayout(await backendDocument(docId), index + 1, heightPt);
    target.set(await withoutWatermarks(docId, index, paragraphs));
  } catch {
    target.set([]);
  }
}

/** A page's layout paragraphs read without translating it, as Electron's `ensureLayout` loads a
 * page it does not translate: `null` until they are read, and while the backend is not running.
 * Each page is asked for once; a failed read counts as a page without paragraphs. */
export function pageLayoutOf(
  docId: string,
  index: number,
  heightPt: number,
): LayoutParagraph[] | null {
  if (backendState().status !== 'ready') return null;
  const key = `${docId}:${index}:${heightPt}`;
  let entry = layouts.get(key);
  if (!entry) {
    const created = untracked(() => signal<LayoutParagraph[] | null>(null));
    layouts.set(key, created);
    void load(created, docId, index, heightPt);
    entry = created;
  }
  return entry();
}
