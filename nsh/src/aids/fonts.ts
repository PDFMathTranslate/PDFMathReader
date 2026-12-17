import { preferences } from '../settings/preferences';
import { stripFontName } from './options';

/** Serif faces whose Han forms suit each language; others take Simplified Chinese's. */
const SERIF_CJK: Record<string, string[]> = {
  Japanese: ['Hiragino Mincho ProN', 'Yu Mincho', 'Noto Serif CJK JP'],
  Korean: ['AppleMyungjo', 'Batang', 'Noto Serif CJK KR'],
  'Traditional Chinese': ['Songti TC', 'PMingLiU', 'Noto Serif CJK TC'],
  'Traditional Chinese (Hong Kong)': ['Songti TC', 'PMingLiU', 'Noto Serif CJK HK'],
};
const serif = (language: string) => [
  'Iowan Old Style',
  'Georgia',
  'Times New Roman',
  ...(SERIF_CJK[language] ?? ['Songti SC', 'SimSun', 'Noto Serif CJK SC']),
  'serif',
];
const SANS = ['system-ui', 'PingFang SC', 'sans-serif'];
const GENERIC = new Set(['serif', 'sans-serif', 'system-ui']);

/** Electron's `translationFontFamily`: the named fonts first (a CJK font after the Latin one,
 * so it draws only what the Latin font lacks), then the serif or sans list; empty when the
 * reader keeps its default font. */
export function fontFamilyList(options: {
  serif: boolean;
  font: string;
  cjkFont: string;
  language: string;
}): string {
  const names = [options.font, options.cjkFont]
    .map((name) => stripFontName(name).trim())
    .filter(Boolean);
  if (!options.serif && !names.length) return '';
  return [...new Set([...names, ...(options.serif ? serif(options.language) : SANS)])]
    .map((family) => (GENERIC.has(family) ? family : `'${family}'`))
    .join(', ');
}

/** The font family translated paragraphs are drawn in (Electron's Ultra fast font: Settings ›
 * Use serif fonts / Specify a font, falling back to the translated document's sans or serif
 * fonts), or `undefined` for the system font. Read it in JSX so it follows the settings. */
export function translationFontFamily(): string | undefined {
  const prefs = preferences();
  const aids = prefs.readingAids;
  const family = fontFamilyList({
    serif: aids.ultraFastSerif,
    font:
      aids.ultraFastFont ||
      (aids.ultraFastSerif ? aids.translatedSerifFont : aids.translatedSansFont),
    cjkFont: aids.ultraFastSerif ? aids.translatedCjkSerifFont : aids.translatedCjkSansFont,
    language: prefs.targetLanguage,
  });
  return family || undefined;
}
