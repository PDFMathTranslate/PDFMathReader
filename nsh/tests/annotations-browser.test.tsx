import { describe, expect, test } from 'nsh/test';
import type { OutlineItem } from 'pdf-native';
import {
  annotationExportName,
  annotationSections,
  EMPTY_FILTER,
  filterCount,
  formatAnnotations,
} from '../src/annotations/browser';
import type { Annotation } from '../src/annotations/state';

function note(id: string, page: number, y: number, extra: Partial<Annotation> = {}): Annotation {
  return {
    id,
    page,
    kind: 'highlight',
    origin: 'source',
    text: `text ${id}`,
    comment: '',
    color: '#FFFF00',
    rects: [{ x: 10, y, width: 50, height: 12 }],
    createdAt: '2026-12-01T10:00:00.000Z',
    modifiedAt: '2026-12-01T10:00:00.000Z',
    ...extra,
  };
}

const OUTLINE = [
  { label: 'Introduction', page: 0, depth: 0 },
  { label: 'Method', page: 1, depth: 0 },
  { label: 'Data', page: 1, depth: 1 },
] as OutlineItem[];

const ITEMS = [
  note('b', 1, 300, { comment: 'check this\nagain', color: '#00FF00' }),
  note('a', 0, 100),
  note('c', 1, 100, { kind: 'comment', text: '', comment: 'only a comment' }),
];

describe('annotation export', () => {
  test('a Markdown list in reading order, comments nested, pages counted from 1', () => {
    expect(formatAnnotations(ITEMS, { format: 'markdown', title: 'paper' })).toBe(
      [
        '# paper',
        '',
        '- text a (p. 1)',
        '- only a comment (p. 2)',
        '- text b (p. 2)',
        '  - check this again',
        '',
      ].join('\n'),
    );
  });

  test('Markdown nested under the deepest heading, parents kept', () => {
    expect(formatAnnotations(ITEMS, { format: 'markdown-outline', outline: OUTLINE })).toBe(
      [
        '- **Introduction**',
        '  - text a (p. 1)',
        '- **Method**',
        '  - **Data**',
        '    - only a comment (p. 2)',
        '    - text b (p. 2)',
        '      - check this again',
        '',
      ].join('\n'),
    );
  });

  test('plain text with page lines and comments', () => {
    expect(formatAnnotations([ITEMS[0]], { format: 'text', title: 'paper' })).toBe(
      ['paper', '', 'p. 2', 'text b', 'Comment: check this again'].join('\n') + '\n',
    );
  });

  test('the file name drops .pdf and characters files cannot have', () => {
    expect(annotationExportName('a/b: c.pdf', 'markdown')).toBe('a-b- c annotations.md');
    expect(annotationExportName('', 'text')).toBe('Document annotations.txt');
  });
});

describe('annotation browser', () => {
  test('searches text and comments, ignoring case and accents', () => {
    const sections = annotationSections(ITEMS, OUTLINE, { ...EMPTY_FILTER, query: 'CHÉCK' });
    expect(sections).toHaveLength(1);
    expect(sections[0].items.map((item) => item.id)).toEqual(['b']);
  });

  test('filters by type, color and chapter', () => {
    const ids = (filter: Partial<typeof EMPTY_FILTER>) =>
      annotationSections(ITEMS, OUTLINE, { ...EMPTY_FILTER, ...filter })[0]?.items.map(
        (item) => item.id,
      ) ?? [];
    expect(ids({ kind: 'comment' })).toEqual(['c']);
    expect(ids({ color: '#00ff00' })).toEqual(['b']);
    expect(ids({ chapter: '2' })).toEqual(['c', 'b']);
    expect(ids({ chapter: '0' })).toEqual(['a']);
  });

  test('filters by the days made, From and To each inclusive, and counts the filters set', () => {
    const items = [
      note('early', 0, 100, { createdAt: '2026-11-20T12:00:00' }),
      note('mid', 0, 200, { createdAt: '2026-12-01T12:00:00' }),
      note('late', 0, 300, { createdAt: '2026-12-10T12:00:00' }),
    ];
    const ids = (from: string, to: string) =>
      annotationSections(items, [], { ...EMPTY_FILTER, from, to })[0]?.items.map(
        (item) => item.id,
      ) ?? [];
    expect(ids('2026-12-01', '')).toEqual(['mid', 'late']);
    expect(ids('', '2026-12-01')).toEqual(['early', 'mid']);
    expect(ids('2026-12-01', '2026-12-01')).toEqual(['mid']);
    expect(filterCount({ ...EMPTY_FILTER, kind: 'comment', from: '2026-12-01' })).toBe(2);
  });

  test('groups by kind, chapter and date', () => {
    const keys = (group: typeof EMPTY_FILTER.group, now?: Date) =>
      annotationSections(ITEMS, OUTLINE, { ...EMPTY_FILTER, group }, now).map(
        (section) => section.key,
      );
    expect(keys('kind')).toEqual(['kind:highlight', 'kind:comment']);
    expect(keys('chapter')).toEqual(['chapter:0', 'chapter:2']);
    expect(keys('date', new Date('2026-12-03T12:00:00.000Z'))).toEqual(['date:week']);
    expect(keys('date', new Date('2027-03-01T12:00:00.000Z'))).toEqual(['date:older']);
  });
});
