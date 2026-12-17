import { localize } from '../../i18n/localize';
import { Muted, Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

const words = {
  en: [
    'Check topic sentences with Jev',
    'Use Jev to check whether the first sentence expresses the paragraph’s main idea when topic-sentence emphasis or outline topic sentences are on. Sends paragraph text concurrently using the shared Jev API Token; failed requests assume yes and keep the emphasis.',
  ],
  zh: [
    '使用 Jev 判断主题句',
    '启用主题句强调或在目录中显示主题句后，使用 Jev 判断段落第一句是否表达段落主旨。使用共用的 Jev API Token 并发发送段落文本；请求失败时按“是”处理，保留强调。',
  ],
};

/** `words` in the interface language. */
const wordsNow = localize('settings/sections/TopicSentenceSection', words.zh, words.en);

/** Settings › Experimental: Electron's `TopicSentenceSettings.vue`. On, topic-sentence emphasis
 * and outline topic sentences keep only paragraphs whose first sentence Jev
 * (`/api/topic-sentence`) finds states the paragraph's main idea. */
export function TopicSentenceSection() {
  const text = () => wordsNow();
  return (
    <>
      <Row label={text()[0]}>
        <Toggle
          testID="setting-topic-sentence-detection"
          label={text()[0]}
          checked={preferences().topicSentenceDetection}
          onChange={(checked) => setPreference('topicSentenceDetection', checked)}
        />
      </Row>
      <Muted>{text()[1]}</Muted>
    </>
  );
}
