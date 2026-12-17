import process from 'process';
import { Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';
import { st } from '../strings';

/** Electron's `InterfaceStyleSettings.vue` (Appearance › Interface, macOS only): Liquid Glass with
 * its resource warning. */
export function LiquidGlassRows() {
  return (
    <If when={process.platform === 'macos'}>
      <Row label={st('liquidGlass')} caption={st('liquidGlassDescription')} divided={false}>
        <Toggle
          testID="setting-liquid-glass"
          label={st('liquidGlass')}
          checked={preferences().interfaceStyle === 'liquid-glass'}
          onChange={(checked) =>
            setPreference('interfaceStyle', checked ? 'liquid-glass' : 'default')
          }
        />
      </Row>
    </If>
  );
}
