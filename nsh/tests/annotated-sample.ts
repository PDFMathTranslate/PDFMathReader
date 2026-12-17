import type { Annotation } from '../src/annotations/state';
import { samplePdf } from './sample-pdf';

const BODY = Array.from(
  { length: 24 },
  (_, index) => `Line ${index + 1} describes the data and how the effect is estimated.`,
);
const PAGES = ['1 Introduction', '2 Method', '2.1 Data', '3 Results'];

/** A four-page paper with a two-level table of contents, for `ANNOTATIONS`. */
export function annotatedPdf(): Uint8Array {
  return samplePdf(
    PAGES.map((heading) => [heading, '', ...BODY]),
    [],
    PAGES.map((title, page) => ({ title, page, depth: title.startsWith('2.1') ? 1 : 0 })),
  );
}

function mark(
  page: number,
  line: number,
  extra: Partial<Annotation> & Pick<Annotation, 'color'>,
): Annotation {
  const at = `2026-12-0${page + 1}T10:00:00.000Z`;
  return {
    id: `sample-${page}-${line}`,
    page,
    kind: 'highlight',
    origin: 'source',
    text: BODY[line - 1],
    comment: '',
    rects: [{ x: 72, y: 90 + (line - 1) * 16, width: 345, height: 14 }],
    createdAt: at,
    modifiedAt: at,
    ...extra,
  };
}

export const ANNOTATIONS: Annotation[] = [
  mark(0, 2, { color: '#FFFF00' }),
  mark(0, 6, { color: '#00FF00', kind: 'comment', comment: 'Compare with the earlier estimate.' }),
  mark(1, 3, { color: '#00FFFF' }),
  mark(2, 4, { color: '#AF52DE', kind: 'comment', comment: 'Which years does this cover?' }),
];
