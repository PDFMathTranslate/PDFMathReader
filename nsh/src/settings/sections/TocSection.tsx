import { readingAids, setReadingAid } from '../../aids/preferences';
import { at } from '../../aids/strings';
import { Muted, Row, Toggle } from '../controls';

/** Settings › Experimental: Generate table of contents (adds Edit › Generate Table of
 * Contents) and Show topic sentences in outline. */
export function TocSection() {
  return (
    <>
      <Row label={at('tocSetting')}>
        <Toggle
          testID="aids-toc-generation"
          label={at('tocSetting')}
          checked={readingAids().tocGenerationEnabled}
          onChange={(checked) => setReadingAid('tocGenerationEnabled', checked)}
        />
      </Row>
      <Muted>{at('tocHint')}</Muted>
      <Row label={at('outlineTopics')}>
        <Toggle
          testID="aids-outline-topics"
          label={at('outlineTopics')}
          checked={readingAids().outlineTopicSentencesEnabled}
          onChange={(checked) => setReadingAid('outlineTopicSentencesEnabled', checked)}
        />
      </Row>
      <Muted>{at('outlineTopicsHint')}</Muted>
    </>
  );
}
