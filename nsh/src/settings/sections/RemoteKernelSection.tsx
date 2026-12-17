import { signal } from 'nsh';
import { at } from '../../aids/strings';
import { checkRemoteKernel, setRemoteKernel } from '../../remote/remoteKernel';
import { Button, Muted, Row, SubOption, TextField, Toggle } from '../controls';
import { preferences } from '../preferences';

/** Settings › Experimental: Use a remote Precise kernel, with its server URL, the service the
 * server is to use and a connection check (Electron's `RemoteKernelSettings.vue`). */
export function RemoteKernelSection() {
  const checking = signal(false);
  const result = signal('');
  const remote = () => preferences().remoteKernel;
  const check = async () => {
    checking.set(true);
    result.set('');
    const health = await checkRemoteKernel(remote().url);
    checking.set(false);
    if (health.status === 'invalid') result.set(at('remoteKernelInvalid'));
    else if (health.status === 'connected')
      result.set(`${at('remoteKernelConnected')}${health.version ? ` (${health.version})` : ''}`);
    else result.set(`${at('remoteKernelUnavailable')}${health.reason ? `: ${health.reason}` : ''}`);
  };
  return (
    <>
      <Row label={at('remoteKernel')}>
        <Toggle
          testID="remote-kernel"
          label={at('remoteKernel')}
          checked={remote().enabled}
          onChange={(checked) => setRemoteKernel('enabled', checked)}
        />
      </Row>
      <Muted>{at('remoteKernelHint')}</Muted>
      <If when={remote().enabled}>
        <SubOption>
          <TextField
            testID="remote-kernel-url"
            label={at('remoteKernelUrl')}
            value={remote().url}
            placeholder="http://127.0.0.1:8890"
            onSave={(value) => {
              result.set('');
              setRemoteKernel('url', value.slice(0, 2048));
            }}
          />
          <TextField
            testID="remote-kernel-service"
            label={at('remoteKernelService')}
            value={remote().service}
            placeholder="siliconflowfree"
            onSave={(value) => setRemoteKernel('service', value.slice(0, 100))}
          />
          <Row label="">
            <Button
              testID="remote-kernel-check"
              label={checking() ? at('remoteKernelChecking') : at('remoteKernelCheck')}
              disabled={checking() || !remote().url.trim()}
              onPress={() => void check()}
            />
          </Row>
          <If when={result()}>
            <Muted testID="remote-kernel-result">{result()}</Muted>
          </If>
        </SubOption>
      </If>
    </>
  );
}
