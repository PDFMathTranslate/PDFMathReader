import { at } from '../aids/strings';
import { kernelFailureText } from '../translation/kernelFailure';
import { navText } from '../navigation/strings';
import { shortcutGroups } from './shortcuts';
import { type SettingsKey, st } from './strings';

export type SettingsSectionId =
  | 'general'
  | 'appearance'
  | 'translation'
  | 'providers'
  | 'shortcuts'
  | 'kernel'
  | 'performance'
  | 'experimental'
  | 'about';

/** A setting the search finds: its caption and the category it is in. */
export interface SettingsSearchEntry {
  section: SettingsSectionId;
  label: string;
}

const own = (section: SettingsSectionId, keys: SettingsKey[]) =>
  keys.map((key) => ({ section, label: st(key) }));

/** Every caption the settings show, in the interface language, by category: the section titles
 * and row labels, as Electron's settings search indexes them (its rendered `h3` and
 * `.setting-row` captions, never values). Pages are not all mounted at once here, so the captions
 * are listed rather than read from the screen. */
export function settingsIndex(): SettingsSearchEntry[] {
  return [
    ...own('general', ['kernelMode', 'mode', 'interaction', 'documentOpenMode', 'interactionMode']),
    ...own('general', ['optimizeParagraphGaps']),
    ...(
      [
        'readingBehavior',
        'forceSmoothScrolling',
        'smoothScrollingMouseOnly',
        'autoHideHeader',
        'restoreDocuments',
        'documentProcessing',
        'defaultPageCrop',
      ] as const
    ).map((key) => ({ section: 'general' as const, label: navText(key) })),
    ...(
      [
        'emphasis',
        'emphasizeTopicSentences',
        'emphasizeInformation',
        'bionicReading',
        'tfidf',
        'ultraFastSerif',
        'ultraFastFont',
        'windowMode',
        'reducePadding',
        'showParagraphBoundaries',
      ] as const
    ).map((key) => ({ section: 'general' as const, label: at(key) })),
    ...(['appIcon', 'accentColor', 'color', 'documentFonts', 'cjkDocumentFonts'] as const).map(
      (key) => ({ section: 'appearance' as const, label: at(key) }),
    ),
    ...own('appearance', ['appearance', 'interface', 'interfaceLanguage']),
    { section: 'appearance', label: kernelFailureText('shortcut') },
    ...own('general', ['autoAlignDocumentWidth']),
    ...own('translation', [
      'languageSection',
      'sourceLanguage',
      'translateInto',
      'behaviorSection',
      'translationMode',
      'reuseTranslations',
      'parallelSection',
      'parallelPages',
      'parallelTranslations',
      'glossary',
    ]),
    ...own('providers', ['translationService', 'apiKey', 'model', 'baseUrl']),
    ...shortcutGroups().flatMap((group) =>
      group.entries.map((entry) => ({ section: 'shortcuts' as const, label: entry.label })),
    ),
    ...own('kernel', ['kernelGuide', 'kernelUv', 'fast', 'precise', 'modeSettings']),
    ...own('performance', [
      'effects',
      'liquidGlass',
      'reduceTransparency',
      'resources',
      'reduceResourceUsage',
      'reduceBackgroundFrameRate',
      'cache',
      'cacheLimit',
      'clearCache',
      'documentCaches',
    ]),
    ...(
      [
        'formulaOcr',
        'tocSetting',
        'outlineTopics',
        'watermark',
        'remoteKernel',
        'companionDiscovery',
        'epub',
      ] as const
    ).map((key) => ({
      section: 'experimental' as const,
      label: at(key),
    })),
    ...own('experimental', ['recentMagicZoom', 'topicSentenceDetection']),
    ...own('about', [
      'versions',
      'appVersion',
      'updates',
      'github',
      'dependencies',
      'autoCheckUpdates',
    ]),
  ];
}

/** A caption folded for matching: compatibility forms joined, case ignored. */
export function normalize(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase().trim();
}
