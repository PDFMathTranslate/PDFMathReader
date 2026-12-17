/** Pure geometry for selecting text on a page image: caret hit testing,
 * ranges to line boxes, the text a range copies and the shapes highlights
 * draw. Boxes are page points from the top left corner of the page as
 * rendered (`PageGeometry`), unless a function says view points. Math that
 * depends on reading direction runs in the page's upright frame, so it
 * works on rotated pages too. */

import type { PageText } from 'pdf-native';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextLineBox {
  start: number;
  end: number;
  box: Box;
  /** The line starts a paragraph after another one (a copy puts a line break before it). */
  paragraph?: boolean;
}

/** A page's text ready for hit testing, in its upright frame. */
export interface PreparedText {
  text: string;
  /** One box per UTF-16 unit; `null` for a character without a glyph. */
  glyphs: (Box | null)[];
  lines: TextLineBox[];
  /** Clockwise quarter turns from the upright frame to the page as rendered. */
  turns: number;
  /** The upright page's size in points. */
  width: number;
  height: number;
}

function turnPoint(prepared: PreparedText, u: number, v: number): [number, number] {
  const { width: w, height: h } = prepared;
  switch (prepared.turns) {
    case 1:
      return [h - v, u];
    case 2:
      return [w - u, h - v];
    case 3:
      return [v, w - u];
    default:
      return [u, v];
  }
}

function unturnPoint(prepared: PreparedText, x: number, y: number): [number, number] {
  const { width: w, height: h } = prepared;
  switch (prepared.turns) {
    case 1:
      return [y, h - x];
    case 2:
      return [w - x, h - y];
    case 3:
      return [w - y, x];
    default:
      return [x, y];
  }
}

function boxFromCorners(a: [number, number], b: [number, number]): Box {
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    width: Math.abs(a[0] - b[0]),
    height: Math.abs(a[1] - b[1]),
  };
}

/** A box of the page as rendered, in the upright frame. */
export function toUpright(prepared: PreparedText, box: Box): Box {
  return boxFromCorners(
    unturnPoint(prepared, box.x, box.y),
    unturnPoint(prepared, box.x + box.width, box.y + box.height),
  );
}

/** A box of the upright frame, on the page as rendered. */
export function fromUpright(prepared: PreparedText, box: Box): Box {
  return boxFromCorners(
    turnPoint(prepared, box.x, box.y),
    turnPoint(prepared, box.x + box.width, box.y + box.height),
  );
}

/** Takes `Pdf.pageText` and the rendered page's size in points. */
export function prepare(page: PageText, widthPt: number, heightPt: number): PreparedText {
  const turns = ((page.turns % 4) + 4) % 4;
  const prepared: PreparedText = {
    text: page.text,
    glyphs: [],
    lines: [],
    turns,
    width: turns % 2 === 1 ? heightPt : widthPt,
    height: turns % 2 === 1 ? widthPt : heightPt,
  };
  for (let index = 0; index * 4 < page.glyphs.length; index++) {
    const [x, y, width, height] = page.glyphs.slice(index * 4, index * 4 + 4);
    prepared.glyphs.push(
      width > 0 && height > 0 ? toUpright(prepared, { x, y, width, height }) : null,
    );
  }
  prepared.lines = page.lines.map((line) => ({
    start: line.start,
    end: line.end,
    box: toUpright(prepared, { x: line.x, y: line.y, width: line.w, height: line.h }),
  }));
  return prepared;
}

/** The caret position (a UTF-16 boundary of `text`) nearest to the point
 * `x, y` of the page as rendered: of the lines whose height holds the point,
 * the nearest horizontally, so a drag past the end of a short line stays on
 * it; else the line scoring least by dx² + (2·dy)² (dx outside the line
 * horizontally, dy to its vertical middle); then the first glyph whose middle
 * is right of the point. */
export function caretAt(prepared: PreparedText, x: number, y: number): number {
  const [u, v] = unturnPoint(prepared, x, y);
  let best: TextLineBox | null = null;
  let bestScore = Infinity;
  let bestInside = false;
  for (const line of prepared.lines) {
    const { box } = line;
    const dx = Math.max(0, box.x - u, u - (box.x + box.width));
    const dy = v - (box.y + box.height / 2);
    const inside = v >= box.y && v <= box.y + box.height;
    const score = inside ? dx * dx : dx * dx + 4 * dy * dy;
    if ((inside && !bestInside) || (inside === bestInside && score < bestScore)) {
      bestScore = score;
      bestInside = inside;
      best = line;
    }
  }
  if (!best) return 0;
  for (let index = best.start; index < best.end; index++) {
    const glyph = prepared.glyphs[index];
    if (glyph && u < glyph.x + glyph.width / 2) return index;
  }
  return best.end;
}

/** How far the point is from the nearest of `prepared`'s lines, in points: 0 on one, `Infinity`
 * when it has none. */
export function lineDistance(prepared: PreparedText, x: number, y: number): number {
  const [u, v] = unturnPoint(prepared, x, y);
  let best = Infinity;
  for (const { box } of prepared.lines) {
    const dx = Math.max(0, box.x - u, u - (box.x + box.width));
    const dy = Math.max(0, box.y - v, v - (box.y + box.height));
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

/** The line holding the character at `index`, or the one just before it. */
export function lineAt(prepared: PreparedText, index: number): TextLineBox | null {
  let found: TextLineBox | null = null;
  for (const line of prepared.lines) {
    if (line.start > index) break;
    found = line;
  }
  return found;
}

const WORD = /[\p{L}\p{N}_]/u;

function isWord(text: string, index: number) {
  return index >= 0 && index < text.length && WORD.test(text[index]);
}

/** The word at caret `index` (the one after it, else the one before). */
export function wordRange(prepared: PreparedText, index: number): [number, number] {
  const { text } = prepared;
  let at = isWord(text, index) ? index : isWord(text, index - 1) ? index - 1 : -1;
  if (at < 0) return [index, Math.min(index + 1, text.length)];
  let start = at;
  while (isWord(text, start - 1)) start--;
  while (isWord(text, at + 1)) at++;
  return [start, at + 1];
}

/** The whole line at caret `index`. */
export function lineRange(prepared: PreparedText, index: number): [number, number] {
  const line = lineAt(prepared, index);
  return line ? [line.start, line.end] : [index, index];
}

/** Boxes in the upright frame whose tops are within 2 points, or that
 * overlap vertically by half the smaller height, and that no column gutter
 * parts, become one. */
export function mergeBoxes(boxes: Box[]): Box[] {
  const merged: Box[] = [];
  for (const box of [...boxes].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const same = merged.find((other) => {
      const overlap =
        Math.min(other.y + other.height, box.y + box.height) - Math.max(other.y, box.y);
      const level =
        Math.abs(other.y - box.y) <= 2 || overlap >= 0.5 * Math.min(other.height, box.height);
      const gap = Math.max(box.x - (other.x + other.width), other.x - (box.x + box.width));
      return level && gap <= 1.5 * Math.max(other.height, box.height);
    });
    if (same) {
      const right = Math.max(same.x + same.width, box.x + box.width);
      const bottom = Math.max(same.y + same.height, box.y + box.height);
      same.x = Math.min(same.x, box.x);
      same.y = Math.min(same.y, box.y);
      same.width = right - same.x;
      same.height = bottom - same.y;
    } else {
      merged.push({ ...box });
    }
  }
  return merged;
}

/** One box per visual line of the characters `start..end`, merged, on the
 * page as rendered, top to bottom. */
export function rangeBoxes(prepared: PreparedText, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  for (const line of prepared.lines) {
    const from = Math.max(start, line.start);
    const to = Math.min(end, line.end);
    if (from >= to) continue;
    let left = Infinity;
    let right = -Infinity;
    for (let index = from; index < to; index++) {
      const glyph = prepared.glyphs[index];
      if (!glyph) continue;
      left = Math.min(left, glyph.x);
      right = Math.max(right, glyph.x + glyph.width);
    }
    if (right > left) {
      boxes.push({ x: left, y: line.box.y, width: right - left, height: line.box.height });
    }
  }
  return mergeBoxes(boxes).map((box) => fromUpright(prepared, box));
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3000-\u303f\uff00-\uffef]/u;

/** The text of `start..end` as a copy gives it: its lines trimmed and
 * joined with a space (none between Chinese or Japanese characters), a
 * word hyphenated at a line end joined again, paragraphs on lines of their own. */
export function selectedText(prepared: PreparedText, start: number, end: number): string {
  let result = '';
  for (const line of prepared.lines) {
    const from = Math.max(start, line.start);
    const to = Math.min(end, line.end);
    if (from >= to) continue;
    const part = prepared.text.slice(from, to).replace(/\s+/g, ' ').trim();
    if (!part) continue;
    if (!result) result = part;
    else if (line.paragraph) result += `\n${part}`;
    else if (/\p{L}-$/u.test(result)) result = result.slice(0, -1) + part;
    else if (CJK.test(result.at(-1) ?? '') || CJK.test(part[0])) result += part;
    else result += ` ${part}`;
  }
  return result;
}

/** `prepared` without the text under `covers` (boxes of the page as
 * rendered): its glyphs there have no box and lines whose middle is under
 * one are gone, so neither a caret nor a selection lands on hidden text. */
export function maskText(prepared: PreparedText, covers: Box[]): PreparedText {
  if (!covers.length) return prepared;
  const upright = covers.map((cover) => toUpright(prepared, cover));
  const under = (box: Box) => hits(upright, box.x + box.width / 2, box.y + box.height / 2);
  return {
    ...prepared,
    glyphs: prepared.glyphs.map((glyph) => (glyph && under(glyph) ? null : glyph)),
    lines: prepared.lines.filter((line) => !under(line.box)),
  };
}

/** The boxes highlights draw, in view points: each padded by 2 and, where
 * lines would touch, cut at the middle between them with a 4 point gap. */
export function highlightShapes(boxes: Box[], scale: number): Box[] {
  const pad = 2;
  const shapes = boxes
    .map((box) => ({
      x: box.x * scale - pad,
      y: box.y * scale - pad,
      width: box.width * scale + 2 * pad,
      height: box.height * scale + 2 * pad,
    }))
    .sort((a, b) => a.y - b.y);
  for (let index = 1; index < shapes.length; index++) {
    const above = shapes[index - 1];
    const below = shapes[index];
    const apart = below.x >= above.x + above.width || above.x >= below.x + below.width;
    if (apart || above.y + above.height + 4 <= below.y) continue;
    const middle = (above.y + above.height - pad + below.y + pad) / 2;
    const bottom = Math.max(above.y + 1, middle - 2);
    const top = Math.min(below.y + below.height - 1, middle + 2);
    above.height = bottom - above.y;
    below.height = below.y + below.height - top;
    below.y = top;
  }
  return shapes;
}

/** How long each line of a creation wipe waits and runs, in ms: `total`
 * split across the lines in order by their widths. */
export function wipeTimings(widths: number[], total = 320): { delay: number; duration: number }[] {
  const sum = widths.reduce((all, width) => all + Math.max(width, 0), 0) || 1;
  let elapsed = 0;
  return widths.map((width) => {
    const duration = (Math.max(width, 0) / sum) * total;
    const timing = { delay: elapsed, duration };
    elapsed += duration;
    return timing;
  });
}

export const MARKER_SIZE = 34;
const MARKER_GAP = 6;

/** Where comment markers go, in view points: on a rail at `railX`, at
 * their highlights' tops (`tops`), stacked 6 points apart, inside the page
 * (`width` by `height` view points). */
export function markerPositions(
  tops: number[],
  railX: number,
  width: number,
  height: number,
): { x: number; y: number }[] {
  const x = Math.max(0, Math.min(railX, width - MARKER_SIZE));
  const order = tops.map((top, index) => ({ top, index })).sort((a, b) => a.top - b.top);
  const positions: { x: number; y: number }[] = tops.map(() => ({ x, y: 0 }));
  let next = -Infinity;
  for (const { top, index } of order) {
    const y = Math.max(top, next);
    positions[index].y = y;
    next = y + MARKER_SIZE + MARKER_GAP;
  }
  let limit = height - MARKER_SIZE;
  for (let rank = order.length - 1; rank >= 0; rank--) {
    const position = positions[order[rank].index];
    position.y = Math.max(0, Math.min(position.y, limit));
    limit = position.y - MARKER_SIZE - MARKER_GAP;
  }
  return positions;
}

/** The right edge of the page's text in points (as rendered), or `null`. */
export function textRight(prepared: PreparedText): number | null {
  let right = -Infinity;
  for (const line of prepared.lines) {
    const box = fromUpright(prepared, line.box);
    right = Math.max(right, box.x + box.width);
  }
  return Number.isFinite(right) ? right : null;
}

/** Whether the point `x, y` (points) is inside one of `boxes`. */
export function hits(boxes: Box[], x: number, y: number, slop = 0): boolean {
  return boxes.some(
    (box) =>
      x >= box.x - slop &&
      x <= box.x + box.width + slop &&
      y >= box.y - slop &&
      y <= box.y + box.height + slop,
  );
}
