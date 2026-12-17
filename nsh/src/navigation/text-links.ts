import type { PageText } from 'pdf-native';

/** A web address found in a page's text: UTF-16 units `start..end` of the text and the URL it
 * opens. */
export interface TextLinkRange {
  start: number;
  end: number;
  url: string;
}

/** A detected link as the page shows it: one box per line it covers, in page points. */
export interface TextLink {
  url: string;
  boxes: { x: number; y: number; width: number; height: number }[];
}

const STOP = '[^\\s<>"，。；：、（）【】《》]';
const DOI_PATTERN = new RegExp(
  `\\b(?:https?:\\/\\/(?:dx\\.)?doi\\.\\s*org\\/\\s*|doi:\\s*)?10\\.\\d{4,9}\\/${STOP}+`,
  'gi',
);
const URL_PATTERN = new RegExp(`\\b(?:https?:\\/\\/|www\\.)${STOP}+`, 'gi');
const ARXIV_PATTERN = /\barXiv:\s*((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?)/gi;
const TRAILING = /[.,;:!?'"\u2018\u2019\u201c\u201d]+$/;
const CLOSERS: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' };

/** Electron's `trimUrl`: trailing punctuation off, and a closing bracket whose opener the URL
 * does not hold. */
function trimUrl(candidate: string): string {
  let url = candidate;
  for (;;) {
    const trimmed = url.replace(TRAILING, '');
    const last = trimmed.at(-1) ?? '';
    const opener = CLOSERS[last];
    if (opener && trimmed.split(opener).length <= trimmed.split(last).length - 1) {
      url = trimmed.slice(0, -1);
      continue;
    }
    if (trimmed === url) return url;
    url = trimmed;
  }
}

/** Electron's `normalize`: a DOI becomes its doi.org address, `www.` gains `https://`; only http
 * and https addresses with a dotted host are kept. */
function normalize(candidate: string): string | null {
  const doi = /^(?:doi:\s*)?(10\.\d{4,9}\/.+)$/i.exec(candidate);
  const raw = doi
    ? `https://doi.org/${doi[1]}`
    : /^www\./i.test(candidate)
      ? `https://${candidate}`
      : candidate;
  try {
    const url = new URL(raw);
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname.includes('.'))
      return null;
    return url.href;
  } catch {
    return null;
  }
}

/** The text with the line breaks inside a wrapped address taken out, as Electron's
 * `detectDoiRanges` joins them (a break after `/`, `-`, `_` or `.` that the next line continues),
 * and where each kept character was in `text`. */
function joinWrapped(text: string): { joined: string; offsets: number[] } {
  const joined: string[] = [];
  const offsets: number[] = [];
  for (let at = 0; at < text.length; at++) {
    const rest = () => text.slice(at + 1).trimStart();
    if (
      (text[at] === '\n' || text[at] === '\r') &&
      /[/\-_.]/.test(joined.at(-1) ?? '') &&
      !/^(?:https?:\/\/|doi:|10\.\d{4,9}\/|www\.)/i.test(rest()) &&
      (joined.at(-1) !== '.' || /^[^\s]*[./]/.test(rest()))
    ) {
      while (at + 1 < text.length && /\s/.test(text[at + 1])) at++;
      continue;
    }
    joined.push(text[at]);
    offsets.push(at);
  }
  return { joined: joined.join(''), offsets };
}

/** The DOIs, web addresses and arXiv identifiers in a page's text, as ranges of it: Electron's
 * `detectDoiRanges` for DOIs (bare, `doi:` or doi.org), the same rules for `http(s)://` and
 * `www.` addresses, and `arXiv:` identifiers opening their arxiv.org abstract. Ranges never
 * overlap and come in text order. */
export function detectTextLinks(text: string): TextLinkRange[] {
  const { joined, offsets } = joinWrapped(text);
  const ranges: TextLinkRange[] = [];
  const add = (index: number, length: number, url: string | null) => {
    if (!url || length <= 0) return;
    const start = offsets[index];
    const end = offsets[index + length - 1] + 1;
    if (!ranges.some((range) => start < range.end && end > range.start))
      ranges.push({ start, end, url });
  };
  for (const match of joined.matchAll(DOI_PATTERN)) {
    const candidate = trimUrl(match[0]);
    add(
      match.index,
      candidate.length,
      normalize(candidate.slice(candidate.search(/10\.\d{4,9}\//)).replace(/\s+/g, '')),
    );
  }
  for (const match of joined.matchAll(URL_PATTERN)) {
    const candidate = trimUrl(match[0]);
    add(match.index, candidate.length, normalize(candidate));
  }
  for (const match of joined.matchAll(ARXIV_PATTERN)) {
    const candidate = trimUrl(match[0]);
    add(match.index, candidate.length, `https://arxiv.org/abs/${trimUrl(match[1])}`);
  }
  return ranges.sort((a, b) => a.start - b.start);
}

/** The links in a page's text with a box per line they cover, from its glyph boxes. */
export function pageTextLinks(page: PageText): TextLink[] {
  const links: TextLink[] = [];
  for (const range of detectTextLinks(page.text)) {
    const boxes: TextLink['boxes'] = [];
    for (const line of page.lines) {
      const start = Math.max(range.start, line.start);
      const end = Math.min(range.end, line.end);
      if (start >= end) continue;
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (let at = start; at < end; at++) {
        const [x, y, w, h] = page.glyphs.slice(at * 4, at * 4 + 4);
        if (!(w > 0 && h > 0)) continue;
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + w);
        bottom = Math.max(bottom, y + h);
      }
      if (right > left) boxes.push({ x: left, y: top, width: right - left, height: bottom - top });
    }
    if (boxes.length) links.push({ url: range.url, boxes });
  }
  return links;
}
