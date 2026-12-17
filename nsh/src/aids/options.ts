import { BIONIC_FIXED_LENGTH, BIONIC_READING_MODES, type BionicReadingMode } from './bionic';

/** Electron's longest accepted font family name (`translation-font.mjs`). */
export const MAX_FONT_NAME_LENGTH = 100;
/** Electron's `MAX_RECENT_DOCUMENT_FONTS`: the families a font popup lists as recently used. */
export const MAX_RECENT_DOCUMENT_FONTS = 8;

/** The reading aids' and document tools' settings, under the key `readingAids` of the
 * preferences. The names are Electron's `reader-preferences.json` keys. */
export interface ReadingAidPreferences {
  emphasizeTopicSentences: boolean;
  emphasizeInformation: boolean;
  emphasizeResearchFindings: boolean;
  emphasizeOrdinals: boolean;
  emphasizeKeyVerbs: boolean;
  emphasizeLogicalConnectives: boolean;
  bionicReading: BionicReadingMode;
  bionicFixedLength: number;
  /** Bionic reading bolds the original pages only, not translations. */
  bionicOriginalOnly: boolean;
  /** Experimental: weigh rare terms of original pages by TF-IDF. */
  tfidfWeightingEnabled: boolean;
  /** Experimental: Edit › Generate Table of Contents for documents without bookmarks. */
  tocGenerationEnabled: boolean;
  /** Experimental: list each section's topic sentences under it in Contents. */
  outlineTopicSentencesEnabled: boolean;
  /** Experimental: hide watermarks while pages are drawn. */
  watermarkRemovalEnabled: boolean;
  /** Recognise formulas the kernels keep as images and offer their LaTeX. */
  formulaOcrEnabled: boolean;
  /** Ultra fast translations in a serif face matched to the target language. */
  ultraFastSerif: boolean;
  /** An installed family for Ultra fast translations; empty for the default. */
  ultraFastFont: string;
  /** Settings › Appearance › Document fonts: installed families that draw the original document's
   * (`original…`) and the translated document's (`translated…`) sans-serif, serif and monospaced
   * text, and their Chinese, Japanese and Korean characters (`…Cjk…`); empty keeps the PDF's own
   * font. */
  originalSansFont: string;
  originalSerifFont: string;
  originalMonoFont: string;
  translatedSansFont: string;
  translatedSerifFont: string;
  translatedMonoFont: string;
  originalCjkSansFont: string;
  originalCjkSerifFont: string;
  originalCjkMonoFont: string;
  translatedCjkSansFont: string;
  translatedCjkSerifFont: string;
  translatedCjkMonoFont: string;
  /** The families last chosen in a document font popup, latest first. */
  recentDocumentFonts: string[];
}

/** Electron's defaults (`preference-state.mjs`). */
export const DEFAULT_READING_AIDS: ReadingAidPreferences = {
  emphasizeTopicSentences: false,
  emphasizeInformation: false,
  emphasizeResearchFindings: true,
  emphasizeOrdinals: true,
  emphasizeKeyVerbs: true,
  emphasizeLogicalConnectives: true,
  bionicReading: 'off',
  bionicFixedLength: BIONIC_FIXED_LENGTH.default,
  bionicOriginalOnly: true,
  tfidfWeightingEnabled: false,
  tocGenerationEnabled: false,
  outlineTopicSentencesEnabled: false,
  watermarkRemovalEnabled: false,
  formulaOcrEnabled: false,
  ultraFastSerif: false,
  ultraFastFont: '',
  originalSansFont: '',
  originalSerifFont: '',
  originalMonoFont: '',
  translatedSansFont: '',
  translatedSerifFont: '',
  translatedMonoFont: '',
  originalCjkSansFont: '',
  originalCjkSerifFont: '',
  originalCjkMonoFont: '',
  translatedCjkSansFont: '',
  translatedCjkSerifFont: '',
  translatedCjkMonoFont: '',
  recentDocumentFonts: [],
};

/** A font family name without the quotes, backslashes and control characters that cannot be
 * in one; inner and trailing spaces stay so names can be typed. */
export function stripFontName(value: unknown): string {
  return typeof value === 'string'
    ? value.replace(/[\p{Cc}"\\;{}]/gu, '').slice(0, MAX_FONT_NAME_LENGTH)
    : '';
}

/** Saved reading-aid settings, each checked and replaced by its default when it is not valid. */
export function parseReadingAids(saved: unknown): ReadingAidPreferences {
  const value = saved && typeof saved === 'object' ? (saved as Record<string, unknown>) : {};
  const parsed = { ...DEFAULT_READING_AIDS } as Record<string, unknown>;
  for (const [key, fallback] of Object.entries(DEFAULT_READING_AIDS)) {
    const item = value[key];
    if (typeof fallback === 'boolean') parsed[key] = typeof item === 'boolean' ? item : fallback;
    else if (typeof fallback === 'string' && key !== 'bionicReading')
      parsed[key] = stripFontName(item);
  }
  parsed.bionicReading = BIONIC_READING_MODES.includes(value.bionicReading as BionicReadingMode)
    ? value.bionicReading
    : DEFAULT_READING_AIDS.bionicReading;
  const length = Number(value.bionicFixedLength);
  parsed.bionicFixedLength =
    Number.isInteger(length) &&
    length >= BIONIC_FIXED_LENGTH.min &&
    length <= BIONIC_FIXED_LENGTH.max
      ? length
      : DEFAULT_READING_AIDS.bionicFixedLength;
  parsed.recentDocumentFonts = Array.isArray(value.recentDocumentFonts)
    ? [
        ...new Set(
          value.recentDocumentFonts
            .filter((name): name is string => typeof name === 'string')
            .map((name) => stripFontName(name).trim())
            .filter(Boolean),
        ),
      ].slice(0, MAX_RECENT_DOCUMENT_FONTS)
    : [];
  return parsed as unknown as ReadingAidPreferences;
}
