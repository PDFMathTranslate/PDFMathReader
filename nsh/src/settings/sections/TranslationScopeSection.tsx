import { localize } from '../../i18n/localize';
import { Muted, Row, TextField, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

const words = {
  en: {
    skipReferences: 'Don’t translate references',
    skipReferencesHint:
      'Stops translating after a References or Bibliography heading in the second half of the document.',
    languageDetection: 'Document language check',
    languageDetectionHint:
      'Use Jev to skip automatic translation when the document matches the target language. Manual translation remains available. Sends only the first 100 characters from each of the first 3 pages. On failure or uncertainty, automatic translation continues.',
    token: 'Custom Jev API Token',
    tokenHint:
      'Custom Token takes priority. Leave blank to use the local TYPESAFE_API_KEY environment variable.',
    continuation: 'Combine interrupted paragraphs with Jev',
    continuationHint:
      'Send adjoining paragraph fragments to Jev using the shared API Token, and translate confirmed continuations as one paragraph. Failed or uncertain checks keep fragments separate. Available with Ultra fast and Fast; Fast combines fragments within each column before typesetting.',
  },
  zh: {
    skipReferences: '不翻译参考文献',
    skipReferencesHint: '在文档后半部分遇到“参考文献”“References”等标题后，停止翻译之后的内容。',
    languageDetection: '文档语言判断',
    languageDetectionHint:
      '通过 Jev 判断文档语言；与目标语言一致时跳过自动翻译，仍可手动翻译。仅发送前三页每页前 100 个字符；失败或不确定时继续自动翻译。',
    token: '自定义 Jev API Token',
    tokenHint: '优先使用自定义 Token；留空则使用本机 TYPESAFE_API_KEY 环境变量。',
    continuation: '使用 Jev 合并被打断的段落',
    continuationHint:
      '使用共用的 API Token 将相邻段落片段发送给 Jev，确认是续接内容后按完整段落翻译。请求失败或结果不确定时保留独立片段。适用于 Ultra fast 和 Fast；Fast 会在排版前合并同一栏内的续接片段。',
  },
};

/** `words` in the interface language. */
const wordsNow = localize('settings/sections/TranslationScopeSection', words.zh, words.en);

const w = () => wordsNow();

/** Electron's `SkipReferencesSettings.vue`, the last of General › Reading behavior. */
export function SkipReferencesRows() {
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
    </>
  );
}

/** Electron's `DocumentLanguageSettings.vue` (Experimental › Translation Behavior): the check,
 * then the custom Jev token every Jev check shares. */
export function DocumentLanguageRows() {
  return (
    <>
      <Row label={w().languageDetection}>
        <Toggle
          testID="setting-document-language"
          label={w().languageDetection}
          checked={preferences().documentLanguageDetection}
          onChange={(checked) => setPreference('documentLanguageDetection', checked)}
        />
      </Row>
      <Muted>{w().languageDetectionHint}</Muted>
      <TextField
        testID="setting-typesafe-token"
        label={w().token}
        value={preferences().jevApiToken}
        masked
        onSave={(value) => setPreference('jevApiToken', value.trim())}
      />
      <Muted>{w().tokenHint}</Muted>
    </>
  );
}

/** Electron's `ParagraphContinuationSettings.vue` (Experimental › Translation Behavior). */
export function ParagraphContinuationRows() {
  return (
    <>
      <Row label={w().continuation}>
        <Toggle
          testID="setting-paragraph-continuation"
          label={w().continuation}
          checked={preferences().paragraphContinuationDetection}
          onChange={(checked) => setPreference('paragraphContinuationDetection', checked)}
        />
      </Row>
      <Muted>{w().continuationHint}</Muted>
    </>
  );
}
