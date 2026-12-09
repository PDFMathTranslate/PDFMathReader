export const selectionSearchQuery = (value) =>
  String(value || '')
    .replace(/\p{P}+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
const normalized = (value) =>
  String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/\s+/gu, '');
// Both offsets increase along the paragraph. A match can start inside an item
// or in the synthetic space between two PDF text items.
function overlappingSpans(spans, start, length) {
  let low = 0;
  let high = spans.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (spans[middle].end <= start) low = middle + 1;
    else high = middle;
  }
  const first = low;
  const end = start + length;
  while (low < spans.length && spans[low].start < end) low++;
  return spans.slice(first, low);
}

export function searchSegments(segments, query, mode = 'fuzzy') {
  const pattern =
    mode === 'fuzzy'
      ? null
      : new RegExp(
          mode === 'regex' ? query : String(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
          'giu',
        );
  const needles = [
    ...new Set(
      String(query || '')
        .trim()
        .split(/\s+/u)
        .map(normalized)
        .filter(Boolean),
    ),
  ];
  if (!needles.length) return [];
  const groups = new Map();
  for (const segment of segments) {
    const key = segment.block || segment.paragraph || 0;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(segment);
  }
  const matches = [];
  for (const group of groups.values()) {
    let text = '';
    const spans = [];
    for (const segment of group) {
      const value = mode === 'fuzzy' ? normalized(segment.text) : String(segment.text || '');
      if (mode !== 'fuzzy' && text && value && !/\s$/u.test(text) && !/^\s/u.test(value)) {
        const previous = spans.at(-1)?.box;
        if (
          !previous ||
          !segment.box ||
          Math.abs(segment.box.y - previous.y) > previous.height * 0.5 ||
          segment.box.x - previous.x - previous.width > previous.height * 0.15
        )
          text += ' ';
      }
      if (!value) continue;
      spans.push({
        start: text.length,
        end: text.length + value.length,
        box: segment.box,
        block: segment.block,
      });
      text += value;
    }
    if (mode !== 'fuzzy') {
      for (const match of text.matchAll(pattern)) {
        if (!match[0].length) continue;
        const start = match.index,
          length = match[0].length;
        const selected = overlappingSpans(spans, start, length);
        if (selected.length)
          matches.push({
            boxes: selected.map((span) => span.box),
            blocks: [...new Set(selected.map((span) => span.block).filter(Boolean))],
          });
      }
    } else if (needles.length === 1) {
      const needle = needles[0];
      for (
        let start = text.indexOf(needle);
        start !== -1;
        start = text.indexOf(needle, start + needle.length)
      ) {
        const selected = overlappingSpans(spans, start, needle.length);
        matches.push({
          boxes: selected.map((span) => span.box),
          blocks: [...new Set(selected.map((span) => span.block).filter(Boolean))],
        });
      }
    } else if (needles.every((needle) => text.includes(needle))) {
      const selected = new Set();
      for (const needle of needles)
        for (
          let start = text.indexOf(needle);
          start !== -1;
          start = text.indexOf(needle, start + needle.length)
        )
          for (const span of overlappingSpans(spans, start, needle.length)) selected.add(span);
      const ordered = spans.filter((span) => selected.has(span));
      matches.push({
        boxes: ordered.map((span) => span.box),
        blocks: [...new Set(ordered.map((span) => span.block).filter(Boolean))],
      });
    }
  }
  return matches;
}

export async function pdfSearchSegments(page) {
  const viewport = page.getViewport({ scale: 1 }),
    content = await page.getTextContent();
  let paragraph = {},
    previous;
  return content.items
    .filter((item) => item.str && item.transform)
    .map((item) => {
      const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      const height = Math.max(1, item.height || Math.hypot(item.transform[2], item.transform[3]));
      const box = { x, y: y - height, width: Math.max(1, item.width), height };
      if (previous) {
        const dy = box.y - previous.y;
        const lineHeight = Math.max(height, previous.height);
        if (
          dy < -lineHeight * 0.5 ||
          dy > lineHeight * 1.6 ||
          (Math.abs(dy) < lineHeight * 0.5 && x > previous.x + previous.width + lineHeight * 3)
        )
          paragraph = {};
      }
      previous = box;
      return { text: item.str, box, paragraph };
    });
}
