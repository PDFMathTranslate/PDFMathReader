import { at } from '../../aids/strings';
import { Muted, Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

/** Settings › Experimental: Auto-discovery of the kernels shared with iPhone and iPad
 * (Electron's `CompanionDiscoverySettings.vue`). */
export function CompanionSection() {
  return (
    <>
      <Row label={at('companionDiscovery')}>
        <Toggle
          testID="companion-discovery"
          label={at('companionDiscovery')}
          checked={preferences().companionDiscoveryEnabled}
          onChange={(checked) => setPreference('companionDiscoveryEnabled', checked)}
        />
      </Row>
      <Muted>{at('companionDiscoveryHint')}</Muted>
    </>
  );
}
