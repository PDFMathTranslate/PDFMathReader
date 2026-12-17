import { Pdf, type PageText } from 'pdf-native';
import { buildLines, type TocItem, type TocLine } from './toc';

/** A gap wider than this many glyph heights splits a line into two items, so a right-aligned
 * page number stands apart from its title. */
const ITEM_GAP = 1;

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/** The positioned pieces of a page's text: each PDFKit line, split at wide gaps, with the
 * median height of its glyphs as its size. Lines of a turned page's frame are skipped. */
export function pageTextItems(page: PageText): TocItem[] {
  const items: TocItem[] = [];
  for (const line of page.lines) {
    if (line.h > line.w * 4 && line.end - line.start > 2) continue;
    let text = '';
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    const heights: number[] = [];
    const flush = () => {
      if (text.trim() && heights.length)
        items.push({ text, x: left, y: top, width: right - left, size: median(heights) });
      text = '';
      left = Infinity;
      right = -Infinity;
      top = Infinity;
      heights.length = 0;
    };
    for (let at = line.start; at < line.end; at++) {
      const [x, y, w, h] = page.glyphs.slice(at * 4, at * 4 + 4);
      const char = page.text[at];
      if (w > 0 && h > 0) {
        if (heights.length && x - right > ITEM_GAP * median(heights)) flush();
        left = Math.min(left, x);
        right = Math.max(right, x + w);
        top = Math.min(top, y);
        heights.push(h);
      }
      if (char !== '\n' && char !== '\r') text += char;
    }
    flush();
  }
  return items;
}

/** The reading-order lines of page `index` (zero-based) of a library document, numbered from
 * 1 as the contents generator counts pages. */
export async function documentPageLines(
  docId: string,
  index: number,
  size: { width: number; height: number },
): Promise<TocLine[]> {
  const page = await Pdf.pageText(docId, index);
  return buildLines(pageTextItems(page), {
    number: index + 1,
    width: size.width,
    height: size.height,
  });
}
