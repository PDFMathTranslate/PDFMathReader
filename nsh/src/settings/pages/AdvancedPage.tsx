import { signal, Text, View } from 'nsh';
import { colors } from '../../shell/theme';
import { engineAvailability, installEngine, refreshEngines } from '../../translation/engines';
import { Button, Muted, palette, Row, Section } from '../controls';
import { ENGINES, preferences } from '../preferences';
import { KernelOptionsSection } from '../sections/KernelOptionsSection';
import { type SettingsKey, st } from '../strings';

type PythonEngine = Exclude<(typeof ENGINES)[number], 'pdf_inspector'>;

const ENGINE_NAMES: Record<(typeof ENGINES)[number], SettingsKey> = {
  pdf_inspector: 'ultraFast',
  pdf_math_fast: 'fast',
  pdf_math_precise: 'precise',
};

/** What a Python kernel's row says: installing, installed (with its version), not installed (with
 * the backend's reason), or still being checked. */
export function kernelStatus(id: PythonEngine): string {
  const state = engineAvailability();
  if (state.installing === id) return st('kernelInstalling');
  if (state.installing === 'uv') return st('kernelInstallingUv');
  const engine = state.engines[id];
  if (!state.checked && !engine) return st('kernelChecking');
  if (engine?.available)
    return engine.version
      ? st('kernelInstalledVersion', { version: engine.version })
      : st('kernelInstalled');
  return engine?.reason
    ? `${st('kernelNotInstalled')} · ${engine.reason}`
    : st('kernelNotInstalled');
}

/** A kernel's traffic light, as Electron's `.kernel-traffic-light`: green when it runs, amber
 * while it installs or is checked, red when it is missing or failed. */
function TrafficLight(props: { id: PythonEngine }) {
  const color = () => {
    const state = engineAvailability();
    if (state.installing === props.id || state.installing === 'uv' || !state.checked)
      return '#ffbd2e';
    return state.engines[props.id]?.available ? '#28c840' : '#ff5f57';
  };
  return <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: color() }} />;
}

/** Until when the kernel error is hidden (Ignore for 5 minutes), in ms since the epoch. */
const errorIgnoredUntil = signal(0);

/** Electron's `KernelErrorPopover`, as a block of the kernel page: the last install or check
 * failure, with Retry (checks the kernels again) and Ignore for 5 minutes. */
export function KernelError() {
  const shown = () =>
    engineAvailability().error && Date.now() >= errorIgnoredUntil()
      ? engineAvailability().error
      : null;
  return (
    <If when={shown()}>
      {(error) => (
        <View
          testID="kernel-error"
          role="alert"
          style={{
            gap: 8,
            padding: 12,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: 'rgba(217,45,32,0.35)',
            backgroundColor: 'rgba(217,45,32,0.06)',
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
            {st('kernelErrorTitle')}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>{error()}</Text>
          <View class="flex-row justify-end" style={{ gap: 8 }}>
            <Button
              testID="kernel-error-ignore"
              label={st('kernelIgnore')}
              onPress={() => errorIgnoredUntil.set(Date.now() + 5 * 60 * 1000)}
            />
            <Button
              testID="kernel-error-retry"
              label={st('kernelRetry')}
              onPress={() => void refreshEngines()}
            />
          </View>
        </View>
      )}
    </If>
  );
}

/** One Python kernel's row: its light, its state, and Install or Reinstall. */
function KernelRow(props: { id: PythonEngine }) {
  const installed = () => engineAvailability().engines[props.id]?.available === true;
  const busy = () => !!engineAvailability().installing;
  return (
    <Row label={st(ENGINE_NAMES[props.id])}>
      <View class="flex-row items-center" style={{ gap: 10 }}>
        <TrafficLight id={props.id} />
        <Text
          testID={`engine-status-${props.id}`}
          style={{ fontSize: 12, color: colors.secondary }}
        >
          {kernelStatus(props.id)}
        </Text>
        <Button
          testID={`engine-install-${props.id}`}
          label={installed() ? st('kernelReinstall') : st('kernelInstall')}
          accessibilityLabel={`${installed() ? st('kernelReinstall') : st('kernelInstall')} ${st(ENGINE_NAMES[props.id])}`}
          disabled={busy()}
          onPress={() => void installEngine(props.id).catch(() => undefined)}
        />
      </View>
    </Row>
  );
}

/** Electron's Advanced Settings page (`KernelInstallGuide` and the kernel maintenance actions):
 * uv, each Python kernel's state with Install or Reinstall, and the last kernel error. */
export function AdvancedPage() {
  void refreshEngines();
  const uv = () => engineAvailability().uv;
  const chosen = () => preferences().engine;
  return (
    <>
      <Section title={st('kernelGuide')}>
        <Row label={st('kernelUv')}>
          <Text testID="kernel-uv" style={{ fontSize: 12, color: colors.secondary }}>
            {uv()?.available
              ? (uv()?.version ?? st('kernelInstalled'))
              : engineAvailability().checked
                ? st('kernelNotInstalled')
                : st('kernelChecking')}
          </Text>
        </Row>
        <If when={engineAvailability().checked && !uv()?.available}>
          <Muted>{st('kernelUvMissing')}</Muted>
        </If>
        <View style={{ height: 1, backgroundColor: palette().border }} />
        <KernelRow id="pdf_math_fast" />
        <KernelRow id="pdf_math_precise" />
        <Muted>{st('kernelInstallNote')}</Muted>
        <If when={chosen() === 'pdf_inspector'}>
          <Muted>{st('kernelBundled')}</Muted>
        </If>
      </Section>
      <Section title={st('modeSettings')}>
        <KernelOptionsSection />
      </Section>
      <KernelError />
    </>
  );
}
