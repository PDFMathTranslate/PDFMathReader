import { computed, View } from 'nsh';
import type { PageLayerProps } from '../reader/types';
import { compactY } from '../translation/compaction';
import { searchOpen } from '../session';
import { searchFor, type SearchBox } from './state';

/** How far a highlight reaches past its line, and the gap kept between two lines' highlights,
 * in view points (Electron's `highlightLineRect`: 2 and 4 screen pixels). */
const PADDING = 2;
const LINE_GAP = 4;

/** Electron's `.search-highlight`: a warm yellow wash with an amber outline. */
const highlightStyle = {
  backgroundColor: 'rgba(255,199,0,0.32)',
  borderWidth: 1,
  borderColor: 'rgba(220,155,0,0.65)',
  borderRadius: 6,
} as const;

interface LineRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Electron's `annotationLineRects`: boxes that overlap by half the shorter one's height are
 * one line, so text runs on one baseline with different font metrics get one highlight. */
function lineRects(rects: LineRect[]): LineRect[] {
  const lines: LineRect[] = [];
  for (const rect of [...rects].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((each) => {
      const overlap =
        Math.min(each.y + each.height, rect.y + rect.height) - Math.max(each.y, rect.y);
      return overlap > 0 && overlap >= Math.min(each.height, rect.height) * 0.5;
    });
    if (!line) {
      lines.push({ ...rect });
      continue;
    }
    const right = Math.max(line.x + line.width, rect.x + rect.width);
    const bottom = Math.max(line.y + line.height, rect.y + rect.height);
    line.x = Math.min(line.x, rect.x);
    line.y = Math.min(line.y, rect.y);
    line.width = right - line.x;
    line.height = bottom - line.y;
  }
  return lines;
}

/** Electron's `highlightLineRect`: a line's box padded by 2 screen pixels, meeting the lines
 * above and below halfway less a 4-pixel gap, kept on the page (page points). */
function highlightRect(
  rect: LineRect,
  rects: LineRect[],
  page: { width: number; height: number },
  scale: number,
): LineRect {
  const padding = PADDING / scale;
  const gap = LINE_GAP / scale;
  const previous = rects.filter((b) => b.y < rect.y - 1).sort((a, b) => b.y - a.y)[0];
  const next = rects.filter((b) => b.y > rect.y + 1).sort((a, b) => a.y - b.y)[0];
  const x = Math.max(0, rect.x - padding);
  const y = Math.max(
    0,
    rect.y - padding,
    previous ? (previous.y + previous.height + rect.y) / 2 + gap / 2 : 0,
  );
  const bottom = Math.min(
    page.height,
    rect.y + rect.height + padding,
    next ? (rect.y + rect.height + next.y) / 2 - gap / 2 : Infinity,
  );
  return {
    x,
    y,
    width: Math.min(page.width, rect.x + rect.width + padding) - x,
    height: Math.max(1, bottom - y),
  };
}

/** The current search match on this page while the search bar is open, as Electron's reader
 * draws `searchHit`: one highlight per line of it (Optimize Paragraph Gaps' cuts applied);
 * the other matches are not marked. */
export function SearchLayer(props: PageLayerProps) {
  const search = () => searchFor(props.page().docId);
  const boxes = computed(() => {
    if (!searchOpen()) return [];
    const hit = search().hits()[search().index()];
    const page = props.page();
    if (!hit || hit.page !== page.index) return [];
    const shown = hit.rects.map((box: SearchBox) => {
      const top = compactY(page, box.y);
      return { x: box.x, y: top, width: box.w, height: compactY(page, box.y + box.h) - top };
    });
    const lines = lineRects(shown);
    const size = { width: page.widthPt, height: page.heightPt };
    return lines.map((line, index) => ({
      key: `${search().index()}:${index}`,
      rect: highlightRect(line, lines, size, page.scale),
    }));
  });
  return (
    <View
      style={{ pointerEvents: 'none', position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}
    >
      <Each of={boxes()} key={(item) => item.key}>
        {(item) => (
          <View
            testID="search-current"
            style={{
              position: 'absolute',
              pointerEvents: 'none',
              left: item().rect.x * props.page().scale,
              top: item().rect.y * props.page().scale,
              width: item().rect.width * props.page().scale,
              height: item().rect.height * props.page().scale,
              ...highlightStyle,
            }}
          />
        )}
      </Each>
    </View>
  );
}
