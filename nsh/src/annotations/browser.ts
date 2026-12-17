import type { OutlineItem } from 'pdf-native';
import type { Annotation } from './state';

/** Annotations in reading order, as Electron's `orderedAnnotations`: by page, then the first
 * line's top and left, then when they were made. */
export function orderedAnnotations<T extends Annotation>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      a.page - b.page ||
      (a.rects[0]?.y ?? 0) - (b.rects[0]?.y ?? 0) ||
      (a.rects[0]?.x ?? 0) - (b.rects[0]?.x ?? 0) ||
      a.createdAt.localeCompare(b.createdAt),
  );
}

/** PDF selections carry hard line breaks; listed and exported items read as single lines. */
export function oneLine(value: string | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const ANNOTATION_EXPORT_FORMATS = {
  markdown: { extension: 'md', name: 'Markdown' },
  'markdown-outline': { extension: 'md', name: 'Markdown' },
  text: { extension: 'txt', name: 'Plain Text' },
} as const;
export type AnnotationExportFormat = keyof typeof ANNOTATION_EXPORT_FORMATS;

/** The annotations an export lists: those with text or a comment, in reading order. */
function exported(items: readonly Annotation[]): Annotation[] {
  return orderedAnnotations(items.filter((item) => oneLine(item.text) || oneLine(item.comment)));
}

function markdownItem(item: Annotation, indent: number): string[] {
  const pad = '  '.repeat(indent);
  const text = oneLine(item.text);
  const comment = oneLine(item.comment);
  const lines = [`${pad}- ${text || comment} (p. ${item.page + 1})`];
  if (text && comment) lines.push(`${pad}  - ${comment}`);
  return lines;
}

/** The deepest outline entry starting at or before `page`; ties on a page take the later, more
 * specific heading. */
function chapterIndex(outline: readonly OutlineItem[], page: number): number {
  let selected = -1;
  outline.forEach((entry, index) => {
    if (entry.page > page) return;
    if (selected < 0 || entry.page >= outline[selected].page) selected = index;
  });
  return selected;
}

function outlineMarkdown(items: Annotation[], outline: readonly OutlineItem[]): string[] {
  const buckets = new Map<number, Annotation[]>();
  const loose: Annotation[] = [];
  for (const item of items) {
    const index = chapterIndex(outline, item.page);
    if (index < 0) loose.push(item);
    else buckets.set(index, [...(buckets.get(index) ?? []), item]);
  }
  const kept = new Set<number>();
  for (const index of buckets.keys()) {
    kept.add(index);
    let depth = outline[index].depth;
    for (let parent = index - 1; parent >= 0 && depth > 0; parent--) {
      if (outline[parent].depth >= depth) continue;
      kept.add(parent);
      depth = outline[parent].depth;
    }
  }
  const lines = loose.flatMap((item) => markdownItem(item, 0));
  outline.forEach((entry, index) => {
    if (!kept.has(index)) return;
    const depth = Math.max(0, entry.depth);
    lines.push(`${'  '.repeat(depth)}- **${oneLine(entry.label) || 'Untitled'}**`);
    for (const item of buckets.get(index) ?? []) lines.push(...markdownItem(item, depth + 1));
  });
  return lines;
}

function plainText(items: Annotation[]): string[] {
  return items.flatMap((item) => {
    const text = oneLine(item.text);
    const comment = oneLine(item.comment);
    return [
      `p. ${item.page + 1}`,
      text || comment,
      ...(text && comment ? [`Comment: ${comment}`] : []),
      '',
    ];
  });
}

/** A document's annotations as Electron's File › Export Annotations writes them: a Markdown list,
 * a Markdown list nested under the outline's headings, or plain text, under the document's title. */
export function formatAnnotations(
  items: readonly Annotation[],
  options: { format: AnnotationExportFormat; outline?: readonly OutlineItem[]; title?: string },
): string {
  const list = exported(items);
  const heading = oneLine(options.title);
  if (options.format === 'text')
    return [...(heading ? [heading, ''] : []), ...plainText(list)].join('\n').trimEnd() + '\n';
  const body =
    options.format === 'markdown-outline'
      ? outlineMarkdown(list, options.outline ?? [])
      : list.flatMap((item) => markdownItem(item, 0));
  return [...(heading ? [`# ${heading}`, ''] : []), ...body].join('\n') + '\n';
}

/** The file name an export suggests: `<title> annotations.md`. */
export function annotationExportName(title: string, format: AnnotationExportFormat): string {
  const base =
    oneLine(title)
      .replace(/\.(pdf|epub)$/i, '')
      .replace(/[/\\:*?"<>|]/g, '-') || 'Document';
  return `${base} annotations.${ANNOTATION_EXPORT_FORMATS[format].extension}`;
}

export type BrowserGroup = 'none' | 'kind' | 'date' | 'color' | 'chapter';
export type DateGroup = 'today' | 'week' | 'month' | 'older' | 'unknown';

/** What the annotation browser shows: a search query and Electron's filters, and the grouping. */
export interface BrowserFilter {
  query: string;
  kind: '' | Annotation['kind'];
  color: string;
  /** The index of an outline entry, as a string, or `''`; `'unknown'` for no chapter. */
  chapter: string;
  /** Electron's From and To: ISO days (`2026-12-18`) the annotation was made on or after, and on
   * or before; `''` for no bound. */
  from: string;
  to: string;
  group: BrowserGroup;
}

export const EMPTY_FILTER: BrowserFilter = {
  query: '',
  kind: '',
  color: '',
  chapter: '',
  from: '',
  to: '',
  group: 'none',
};

/** How many of the filters are set, as Electron's `filterCount` (shown on the Filter button). */
export function filterCount(filter: BrowserFilter): number {
  return [filter.kind, filter.color, filter.chapter, filter.from, filter.to].filter(Boolean).length;
}

/** An ISO day (`2026-12-18`) as `localDay` counts it, or null for none. */
function boundDay(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match
    ? Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000)
    : null;
}

export interface BrowserSection {
  /** `all`, `kind:highlight`, `date:today`, `color:#ffff00`, `chapter:3`, `chapter:unknown`… */
  key: string;
  /** A chapter's title, a color's value, else the key's last part. */
  label: string;
  items: Annotation[];
}

function folded(value: string | undefined): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase();
}

function localDay(value: string | Date | undefined): number | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000);
}

function dateGroup(createdAt: string, today: number | null): DateGroup {
  const day = localDay(createdAt);
  if (day === null || today === null) return 'unknown';
  const age = today - day;
  if (age <= 0) return 'today';
  if (age <= 6) return 'week';
  if (age <= 29) return 'month';
  return 'older';
}

/** The index of the outline entry an annotation on `page` falls under, or -1. */
export function chapterOf(outline: readonly OutlineItem[], page: number): number {
  return chapterIndex(outline, page);
}

const DATE_ORDER: DateGroup[] = ['today', 'week', 'month', 'older', 'unknown'];

/** The annotation browser's sections, as Electron's `annotationSections`: the annotations that
 * match the query (in their text or comment, ignoring case and accents) and the filters, in
 * reading order, in one section or grouped by kind, date, color or chapter. */
export function annotationSections(
  items: readonly Annotation[],
  outline: readonly OutlineItem[],
  filter: BrowserFilter,
  now: Date = new Date(),
): BrowserSection[] {
  const query = folded(filter.query).trim();
  const today = localDay(now);
  const from = boundDay(filter.from ?? '');
  const to = boundDay(filter.to ?? '');
  const inRange = (createdAt: string) => {
    if (from === null && to === null) return true;
    const day = localDay(createdAt);
    return day !== null && (from === null || day >= from) && (to === null || day <= to);
  };
  const records = orderedAnnotations(items)
    .map((item) => {
      const chapter = chapterOf(outline, item.page);
      return {
        item,
        color: item.color.trim().toLowerCase(),
        chapter: chapter < 0 ? 'unknown' : String(chapter),
        date: dateGroup(item.createdAt, today),
      };
    })
    .filter(
      (record) =>
        (!query ||
          folded(record.item.text).includes(query) ||
          folded(record.item.comment).includes(query)) &&
        (!filter.kind || record.item.kind === filter.kind) &&
        (!filter.color || record.color === filter.color.toLowerCase()) &&
        (!filter.chapter || record.chapter === filter.chapter) &&
        inRange(record.item.createdAt),
    );
  if (!records.length) return [];
  if (filter.group === 'none')
    return [{ key: 'all', label: 'all', items: records.map((record) => record.item) }];
  const buckets = new Map<string, BrowserSection>();
  for (const record of records) {
    const value =
      filter.group === 'kind'
        ? record.item.kind
        : filter.group === 'date'
          ? record.date
          : filter.group === 'color'
            ? record.color || 'unknown'
            : record.chapter;
    const key = `${filter.group}:${value}`;
    const label =
      filter.group === 'chapter' && value !== 'unknown'
        ? oneLine(outline[Number(value)]?.label)
        : value;
    if (!buckets.has(key)) buckets.set(key, { key, label, items: [] });
    buckets.get(key)!.items.push(record.item);
  }
  const sections = [...buckets.values()];
  const rank = (section: BrowserSection): number => {
    const value = section.key.slice(filter.group.length + 1);
    if (filter.group === 'date') return DATE_ORDER.indexOf(value as DateGroup);
    if (filter.group === 'kind') return value === 'highlight' ? 0 : 1;
    if (filter.group === 'chapter') return value === 'unknown' ? Infinity : Number(value);
    return 0;
  };
  return sections.sort((a, b) => rank(a) - rank(b));
}
