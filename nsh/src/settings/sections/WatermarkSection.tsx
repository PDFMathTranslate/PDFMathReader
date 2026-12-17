import { readingAids, setReadingAid } from '../../aids/preferences';
import { at } from '../../aids/strings';
import { Muted, Row, Toggle } from '../controls';

/** Settings › Experimental › Remove watermarks. */
export function WatermarkSection() {
  return (
    <>
      <Row label={at('watermark')}>
        <Toggle
          testID="aids-watermark"
          label={at('watermark')}
          checked={readingAids().watermarkRemovalEnabled}
          onChange={(checked) => setReadingAid('watermarkRemovalEnabled', checked)}
        />
      </Row>
      <Muted>{at('watermarkHint')}</Muted>
    </>
  );
}
