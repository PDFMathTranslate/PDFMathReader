/** The translated paragraphs drawn over a page as text the annotation
 * layer selects, the same way it selects the page's own text: one string,
 * a box per character, a box per laid-out line. */

import type { ShownParagraph } from '../translation/state';
import type { Box, PreparedText } from './geometry';

/** The width of `text` in `font` (a CSS font such as `600 12px system-ui`). */
export type Measure = (text: string, font: string) => number;

/** Where one paragraph is in the prepared text. */
export interface TranslatedBlock {
  id: number;
  language: string;
  start: number;
  end: number;
  cover: Box;
}

export interface TranslatedText extends PreparedText {
  blocks: TranslatedBlock[];
}

/** Joins `paragraphs` with line breaks and gives each character of each
 * drawn line a box: the line's own box, split by the characters' measured
 * widths scaled to fill it (a justified line spreads them the same way).
 * Characters of lines cut off by the paragraph's box have none. */
export function prepareTranslation(
  paragraphs: ShownParagraph[],
  width: number,
  height: number,
  measure: Measure,
): TranslatedText {
  const prepared: TranslatedText = {
    text: '',
    glyphs: [],
    lines: [],
    turns: 0,
    width,
    height,
    blocks: [],
  };
  for (const paragraph of paragraphs) {
    if (prepared.text) {
      prepared.text += '\n';
      prepared.glyphs.push(null);
    }
    const base = prepared.text.length;
    prepared.text += paragraph.text;
    prepared.glyphs.push(...Array.from({ length: paragraph.text.length }, () => null));
    prepared.blocks.push({
      id: paragraph.id,
      language: paragraph.language,
      start: base,
      end: base + paragraph.text.length,
      cover: paragraph.cover,
    });
    const font = `${paragraph.fontWeight} ${paragraph.fontSize}px system-ui`;
    let cursor = 0;
    paragraph.lines.forEach((line, index) => {
      const content = line.text.replace(/\s+$/u, '');
      if (!content) return;
      let at = paragraph.text.indexOf(content, cursor);
      if (at < 0) at = cursor;
      const length = Math.min(content.length, paragraph.text.length - at);
      if (length <= 0) return;
      cursor = at + length;
      const units = paragraph.text.slice(at, at + length);
      const widths = Array.from(units, (unit) => measure(unit, font));
      const total = widths.reduce((sum, value) => sum + value, 0);
      const factor = total > 0 ? line.box.width / total : 0;
      let x = line.box.x;
      let unit = base + at;
      Array.from(units).forEach((character, position) => {
        const glyphWidth = widths[position] * factor;
        prepared.glyphs[unit] = { x, y: line.box.y, width: glyphWidth, height: line.box.height };
        unit += character.length;
        x += glyphWidth;
      });
      prepared.lines.push({
        start: base + at,
        end: base + at + length,
        box: { ...line.box },
        paragraph: index === 0 && base > 0,
      });
    });
  }
  return prepared;
}

/** The paragraph holding the character at `index`, if any. */
export function blockAt(text: TranslatedText, index: number): TranslatedBlock | undefined {
  return text.blocks.find((block) => index >= block.start && index < block.end);
}
