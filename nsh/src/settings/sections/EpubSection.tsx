import { at } from '../../aids/strings';
import { Muted, Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

/** Settings › Experimental: Support EPUB files (Electron's `EpubSettings.vue`). */
export function EpubSection() {
  return (
    <>
      <Row label={at('epub')}>
        <Toggle
          testID="epub-support"
          label={at('epub')}
          checked={preferences().epubEnabled}
          onChange={(checked) => setPreference('epubEnabled', checked)}
        />
      </Row>
      <Muted>{at('epubHint')}</Muted>
    </>
  );
}
