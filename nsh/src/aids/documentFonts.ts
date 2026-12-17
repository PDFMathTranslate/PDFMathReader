import { effect, untracked } from 'nsh';
import { Pdf } from 'pdf-native';
import { getJson } from '../backend';
import { MAX_RECENT_DOCUMENT_FONTS, type ReadingAidPreferences } from './options';
import { readingAids, setReadingAid } from './preferences';
import { renderRevision } from './watermark';

/** Electron's document font styles, in the order `Pdf.setDocumentFonts` takes them. */
export const DOCUMENT_FONT_STYLES = ['serif', 'sans', 'mono'] as const;
export type DocumentFontStyle = (typeof DOCUMENT_FONT_STYLES)[number];
export type DocumentKind = 'original' | 'translated';

const capitalized = (text: string) => text[0].toUpperCase() + text.slice(1);

/** The preference key of a document font: `originalSerifFont`, `translatedCjkMonoFont`, … */
export function documentFontKey(
  kind: DocumentKind,
  style: DocumentFontStyle,
  cjk: boolean,
): keyof ReadingAidPreferences {
  return `${kind}${cjk ? 'Cjk' : ''}${capitalized(style)}Font` as keyof ReadingAidPreferences;
}

/** The six families of `kind` (serif, sans-serif, monospaced; then the same for CJK). */
export function documentFamilies(aids: ReadingAidPreferences, kind: DocumentKind): string[] {
  return [false, true].flatMap((cjk) =>
    DOCUMENT_FONT_STYLES.map((style) => String(aids[documentFontKey(kind, style, cjk)] ?? '')),
  );
}

/** Electron's `rememberFont`: `name` first among the recently used fonts. */
export function rememberFont(recent: readonly string[], name: string): string[] {
  return name
    ? [name, ...recent.filter((other) => other !== name)].slice(0, MAX_RECENT_DOCUMENT_FONTS)
    : [...recent];
}

/** Chooses `name` (empty for the document's own font) for one document font and remembers it
 * among the recently used ones. */
export function chooseDocumentFont(
  kind: DocumentKind,
  style: DocumentFontStyle,
  cjk: boolean,
  name: string,
): void {
  setReadingAid(documentFontKey(kind, style, cjk), name as never);
  setReadingAid(
    'recentDocumentFonts',
    rememberFont(untracked(readingAids).recentDocumentFonts, name),
  );
}

/** Installed families by style, as the backend's `/api/fonts` lists them (Electron's
 * `installed-fonts.mjs`): `cjk` holds the families that cover CJK text. */
export interface InstalledFonts {
  sans: string[];
  serif: string[];
  mono: string[];
  cjk: string[];
}

let installed: Promise<InstalledFonts> | null = null;

/** The installed fonts, read once; a failed read is tried again next time. */
export function loadInstalledFonts(): Promise<InstalledFonts> {
  installed ??= getJson<InstalledFonts>('/api/fonts').then(
    (fonts) => ({
      sans: fonts?.sans ?? [],
      serif: fonts?.serif ?? [],
      mono: fonts?.mono ?? [],
      cjk: fonts?.cjk ?? [],
    }),
    (error) => {
      installed = null;
      throw error;
    },
  );
  return installed;
}

/** One item of a document font popup: a family, a section title (disabled) or the document's
 * own font (`value` ''). */
export interface FontMenuItem {
  value: string;
  title: string;
  header?: boolean;
}

const RECENT = 'recent:';
const DEFAULT = 'default:';

/** Electron's `documentFontMenu`: the document's own font, then recently used families, then the
 * installed ones by style with the popup's style first; CJK popups list only families that cover
 * CJK text. `labels` names the sections. */
export function documentFontMenu(options: {
  fonts: InstalledFonts | null;
  style: DocumentFontStyle;
  value: string;
  recent: readonly string[];
  cjk: boolean;
  labels: { default: string; recent: string; missing: (name: string) => string } & Record<
    DocumentFontStyle,
    string
  >;
}): FontMenuItem[] {
  const { fonts, style, value, recent, cjk, labels } = options;
  const only = cjk && fonts?.cjk.length ? new Set(fonts.cjk) : null;
  const listed = (key: DocumentFontStyle) =>
    (fonts?.[key] ?? []).filter((name) => !only || only.has(name));
  const known = new Set(DOCUMENT_FONT_STYLES.flatMap(listed));
  const items: FontMenuItem[] = [{ value: DEFAULT, title: labels.default }];
  if (value && fonts && !known.has(value)) {
    const isInstalled = DOCUMENT_FONT_STYLES.some((key) => fonts[key].includes(value));
    items.push({ value, title: isInstalled ? value : labels.missing(value) });
  }
  const used = recent.filter((name) => !fonts || known.has(name));
  if (used.length) {
    items.push({ value: 'section:recent', title: labels.recent, header: true });
    for (const name of used) items.push({ value: RECENT + name, title: name });
  }
  for (const key of [style, ...DOCUMENT_FONT_STYLES.filter((other) => other !== style)]) {
    const names = listed(key);
    if (!names.length) continue;
    items.push({ value: `section:${key}`, title: labels[key], header: true });
    for (const name of names) items.push({ value: name, title: name });
  }
  return items;
}

/** The popup value of a chosen font (`''` is the document's own). */
export const fontMenuValue = (name: string) => name || DEFAULT;

/** Electron's `chosenFont`: the family an item stands for, `''` for the document's font, `null`
 * for a section title. */
export function chosenFont(value: string): string | null {
  if (value.startsWith('section:')) return null;
  if (value === DEFAULT) return '';
  return value.startsWith(RECENT) ? value.slice(RECENT.length) : value;
}

let applied: string | null = null;

/** Keeps the native renderer's document fonts in step with the settings: pages are drawn again
 * when they change (`ext/pdf-native/src/fonts.rs`). */
effect(() => {
  const aids = readingAids();
  const original = documentFamilies(aids, 'original');
  const translated = documentFamilies(aids, 'translated');
  const key = JSON.stringify([original, translated]);
  if (key === applied) return;
  const first = applied === null;
  applied = key;
  try {
    Pdf.setDocumentFonts(original, translated);
  } catch {
    return;
  }
  if (!first || [...original, ...translated].some(Boolean))
    untracked(() => renderRevision.update((value) => value + 1));
});
