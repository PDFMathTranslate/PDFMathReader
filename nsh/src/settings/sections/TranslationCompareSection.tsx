import { tr } from '../../translation/strings';
import { Muted, Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

/** Settings › Experimental › Compare translations: Electron's `TranslationCompareSettings.vue`.
 * On, Translation › Compare… opens the side-by-side comparison. */
export function TranslationCompareSection() {
  return (
    <>
      <Row label={tr('compareSetting')}>
        <Toggle
          testID="setting-translation-compare"
          label={tr('compareSetting')}
          checked={preferences().translationCompareEnabled}
          onChange={(checked) => setPreference('translationCompareEnabled', checked)}
        />
      </Row>
      <Muted>{tr('compareHint')}</Muted>
    </>
  );
}
