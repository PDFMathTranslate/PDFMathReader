import { localize } from '../../i18n/localize';
import { Muted, Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

const words = {
  en: [
    'Automatically align document widths',
    'On opening, scales pages to the most common page width and saves the changes to the source file.',
  ],
  zh: [
    '自动对齐文档宽度',
    '打开文档时，将各页等比例缩放至最常见的页面宽度，并保存修改。此功能会修改源文件。',
  ],
};

/** `words` in the interface language. */
const wordsNow = localize('settings/sections/AutoAlignSection', words.zh, words.en);

/** Settings › General › Document defaults: Electron's `autoAlignDocumentWidth` switch in
 * `DocumentDefaultsSettings.vue`. The behaviour is `src/documents/autoAlign.ts`. */
export function AutoAlignSection() {
  const text = () => wordsNow();
  return (
    <>
      <Row label={text()[0]}>
        <Toggle
          testID="setting-auto-align-document-width"
          label={text()[0]}
          checked={preferences().autoAlignDocumentWidth}
          onChange={(checked) => setPreference('autoAlignDocumentWidth', checked)}
        />
      </Row>
      <Muted>{text()[1]}</Muted>
    </>
  );
}
