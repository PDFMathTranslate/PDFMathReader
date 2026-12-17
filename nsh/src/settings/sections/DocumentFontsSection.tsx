import { computed, resource, Text, View } from 'nsh';
import {
  chooseDocumentFont,
  chosenFont,
  DOCUMENT_FONT_STYLES,
  type DocumentFontStyle,
  type DocumentKind,
  documentFontKey,
  documentFontMenu,
  fontMenuValue,
  loadInstalledFonts,
} from '../../aids/documentFonts';
import { readingAids } from '../../aids/preferences';
import { type AidsKey, at } from '../../aids/strings';
import { colors } from '../../shell/theme';
import { Muted, PopUp, Section } from '../controls';

const STYLE_LABELS: Record<DocumentFontStyle, AidsKey> = {
  sans: 'fontSans',
  serif: 'fontSerif',
  mono: 'fontMono',
};

/** Electron's typical fonts of each style, shown under each popup. */
const EXAMPLES: Record<'text' | 'cjk', Record<DocumentFontStyle, string>> = {
  text: {
    sans: 'Helvetica, Arial, Calibri',
    serif: 'Times, Georgia, Cambria',
    mono: 'Courier, Menlo, Consolas',
  },
  cjk: {
    sans: 'PingFang SC, Microsoft YaHei, Noto Sans CJK',
    serif: 'Songti SC, SimSun, Noto Serif CJK',
    mono: 'Sarasa Mono, Noto Sans Mono CJK',
  },
};

/** Electron lists sans-serif first in the settings. */
const SHOWN_STYLES: DocumentFontStyle[] = ['sans', 'serif', 'mono'];

/** Settings › Appearance › Document fonts, or with `cjk` CJK document fonts (Electron's
 * `DocumentFontSettings.vue`): for the original and the translated document, the installed
 * family that redraws its sans-serif, serif and monospaced text, or the document's own font.
 * Popups list recently chosen families first, then installed families by style (`/api/fonts`). */
export function DocumentFontsSection(props: { cjk?: boolean }) {
  const cjk = !!props.cjk;
  const fonts = resource(
    () => true,
    () => loadInstalledFonts().catch(() => 'failed' as const),
  );
  const status = computed(() => {
    const value = fonts();
    return value === undefined ? 'loading' : value === 'failed' ? 'failed' : 'ready';
  });
  const installed = () => {
    const value = fonts();
    return value && value !== 'failed' ? value : null;
  };
  const labels = {
    get default() {
      return at('fontDefault');
    },
    get recent() {
      return at('fontRecent');
    },
    missing: (name: string) => at('fontMissing', { name }),
    get sans() {
      return at('fontSans');
    },
    get serif() {
      return at('fontSerif');
    },
    get mono() {
      return at('fontMono');
    },
  };
  const prefix = cjk ? 'document-font-cjk' : 'document-font';
  return (
    <Section title={at(cjk ? 'cjkDocumentFonts' : 'documentFonts')}>
      <Muted>{at(cjk ? 'cjkDocumentFontsHint' : 'documentFontsHint')}</Muted>
      <If when={status() !== 'ready'}>
        <Muted testID={`${prefix}-status`}>
          {at(status() === 'failed' ? 'fontsFailed' : 'fontsLoading')}
        </Muted>
      </If>
      {(['original', 'translated'] as DocumentKind[]).map((kind) => (
        <View style={{ gap: 8 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
            {at(kind === 'original' ? 'fontOriginal' : 'fontTranslated')}
          </Text>
          {SHOWN_STYLES.filter((style) => DOCUMENT_FONT_STYLES.includes(style)).map((style) => {
            const value = () => String(readingAids()[documentFontKey(kind, style, cjk)] ?? '');
            const items = () =>
              documentFontMenu({
                fonts: installed(),
                style,
                value: value(),
                recent: readingAids().recentDocumentFonts,
                cjk,
                labels,
              }).map((item) => ({ value: item.value, title: item.title, disabled: item.header }));
            return (
              <View
                class="flex-row items-center justify-between"
                style={{ minHeight: 32, gap: 16, paddingLeft: 12 }}
              >
                <View class="flex-1" style={{ gap: 2 }}>
                  <Text style={{ fontSize: 13, color: colors.text }}>
                    {at(STYLE_LABELS[style])}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.secondary }}>
                    {EXAMPLES[cjk ? 'cjk' : 'text'][style]}
                  </Text>
                </View>
                <PopUp
                  testID={`${prefix}-${kind}-${style}`}
                  label={`${at(kind === 'original' ? 'fontOriginal' : 'fontTranslated')} ${at(STYLE_LABELS[style])}`}
                  value={fontMenuValue(value())}
                  items={items()}
                  searchable
                  width={220}
                  onChange={(chosen) => {
                    const name = chosenFont(chosen);
                    if (name !== null) chooseDocumentFont(kind, style, cjk, name);
                  }}
                />
              </View>
            );
          })}
        </View>
      ))}
    </Section>
  );
}
