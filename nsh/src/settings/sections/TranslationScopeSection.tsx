import { uiLanguage } from '../../shell/strings';
import { Muted, Row, TextField, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

const words = {
  en: {
    skipReferences: 'Don’t translate references',
    skipReferencesHint:
      'Stops translating after a References or Bibliography heading in the second half of the document.',
    languageDetection: 'Skip documents already in the target language',
    languageDetectionHint:
      'Before translating a document automatically, samples of its first pages go to the Typesafe classifier; a document already in the target language is left as it is.',
    token: 'Typesafe API token',
    tokenHint: 'Empty uses the backend’s own key when it has one.',
    continuation: 'Combine interrupted paragraphs',
    continuationHint:
      'Sends adjoining paragraph fragments (across a page or column break) to the Typesafe classifier with the token below, and translates confirmed continuations as one paragraph. Failed or uncertain checks keep fragments separate. Applies to Ultra Fast.',
  },
  zh: {
    skipReferences: '不翻译参考文献',
    skipReferencesHint: '在文档后半部分遇到“参考文献”“References”等标题后，停止翻译之后的内容。',
    languageDetection: '跳过已是目标语言的文档',
    languageDetectionHint:
      '自动翻译文档前，将前几页的文字样本发送给 Typesafe 分类器；文档已是目标语言时不翻译。',
    token: 'Typesafe API 令牌',
    tokenHint: '留空时使用后端自带的密钥（如有）。',
    continuation: '合并被打断的段落',
    continuationHint:
      '使用下方令牌将相邻段落片段（跨页或跨栏）发送给 Typesafe 分类器，确认是续接内容后按完整段落翻译。请求失败或结果不确定时保留独立片段。适用于 Ultra Fast。',
  },
};

const w = () => words[uiLanguage()];

/** Settings › Translation Behavior, after the translation mode: Electron's
 * `SkipReferencesSettings.vue`, `DocumentLanguageSettings.vue` and
 * `ParagraphContinuationSettings.vue`, with the Typesafe token both classifiers use. */
export function TranslationScopeSection() {
  return (
    <>
      <Row label={w().skipReferences}>
        <Toggle
          testID="setting-skip-references"
          label={w().skipReferences}
          checked={preferences().skipReferences}
          onChange={(checked) => setPreference('skipReferences', checked)}
        />
      </Row>
      <Muted>{w().skipReferencesHint}</Muted>
      <Row label={w().languageDetection}>
        <Toggle
          testID="setting-document-language"
          label={w().languageDetection}
          checked={preferences().documentLanguageDetection}
          onChange={(checked) => setPreference('documentLanguageDetection', checked)}
        />
      </Row>
      <Muted>{w().languageDetectionHint}</Muted>
      <Row label={w().continuation}>
        <Toggle
          testID="setting-paragraph-continuation"
          label={w().continuation}
          checked={preferences().paragraphContinuationDetection}
          onChange={(checked) => setPreference('paragraphContinuationDetection', checked)}
        />
      </Row>
      <Muted>{w().continuationHint}</Muted>
      <If
        when={
          preferences().documentLanguageDetection || preferences().paragraphContinuationDetection
        }
      >
        <TextField
          testID="setting-typesafe-token"
          label={w().token}
          value={preferences().jevApiToken}
          masked
          onSave={(value) => setPreference('jevApiToken', value.trim())}
        />
        <Muted>{w().tokenHint}</Muted>
      </If>
    </>
  );
}
