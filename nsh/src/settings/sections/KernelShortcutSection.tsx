import { kernelFailureText } from '../../translation/kernelFailure';
import { Row, Toggle } from '../controls';
import { preferences, setPreference } from '../preferences';

/** Settings › Appearance: Electron's "Show kernel switching shortcut in toolbar". On, the
 * toolbar shows a kernel pop-up (`KernelToolbarItems`). */
export function KernelShortcutSection() {
  return (
    <Row label={kernelFailureText('shortcut')} divided={false}>
      <Toggle
        testID="setting-kernel-toolbar-shortcut"
        label={kernelFailureText('shortcut')}
        checked={preferences().showKernelToolbarShortcut}
        onChange={(checked) => setPreference('showKernelToolbarShortcut', checked)}
      />
    </Row>
  );
}
