import { signal, View } from 'nsh';
import { InstallGuideDebug } from '../../developer/InstallGuideDebug';
import { closeDeveloper, developerOpen, openDeveloper } from '../../developer/state';
import { dt } from '../../developer/strings';
import { errorMessage } from '../../backend';
import { engineAvailability, installEngine, refreshEngines } from '../../translation/engines';
import { Button, Muted, palette, Row, Section, Toggle } from '../controls';
import { preferences } from '../preferences';
import { KernelOptionsSection } from '../sections/KernelOptionsSection';
import { UltraFastFontRows } from '../sections/ReadingAidsSection';
import { st } from '../strings';
import { KernelInstallGuide } from './KernelGuide';

/** The chosen Python kernel's Reinstall and Rebuild (from its repository), for a kernel that is
 * installed and with uv there to do it; the built-in kernel says it comes with the app. */
function KernelMaintenance() {
  const reinstall = (source: 'release' | 'git') => {
    const { engine } = preferences();
    if (engine !== 'pdf_inspector')
      void installEngine(engine, { reinstall: true, source }).catch(() => undefined);
  };
  const busy = () => engineAvailability().installing !== null;
  const disabled = () => busy() || !engineAvailability().uv?.available;
  return (
    <If
      when={preferences().engine !== 'pdf_inspector'}
      else={
        <View class="flex-row justify-end">
          <Muted testID="kernel-bundled">{st('kernelBundled')}</Muted>
        </View>
      }
    >
      <View class="flex-row justify-end" style={{ gap: 8 }}>
        <Button
          testID="kernel-reinstall"
          label={busy() ? st('kernelUpdating') : st('kernelReinstall')}
          disabled={disabled()}
          onPress={() => reinstall('release')}
        />
        <Button
          testID="kernel-rebuild"
          label={busy() ? st('kernelUpdating') : st('kernelRebuild')}
          disabled={disabled()}
          onPress={() => reinstall('git')}
        />
      </View>
    </If>
  );
}

/** Electron's `DeveloperOptions.vue` at the top of Developer options: Developer mode, which
 * opens the developer console (closing the console turns it off), Open developer console while
 * it is on, and Debug installation guide…, over a hairline. */
function DeveloperMode() {
  const busy = signal(false);
  const error = signal<string | null>(null);
  const guide = signal(false);
  const toggle = (enabled: boolean) => {
    if (busy()) return;
    error.set(null);
    if (!enabled) {
      closeDeveloper();
      return;
    }
    busy.set(true);
    openDeveloper()
      .catch((cause: unknown) => error.set(errorMessage(cause)))
      .finally(() => busy.set(false));
  };
  return (
    <View
      testID="developer-mode"
      style={{
        gap: 8,
        paddingBottom: 16,
        marginBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: palette().divider,
      }}
    >
      <Row label={dt().developerMode}>
        <Toggle
          testID="setting-developer-mode"
          label={dt().developerMode}
          checked={developerOpen()}
          onChange={toggle}
        />
      </Row>
      <Muted>{dt().developerHint}</Muted>
      <View class="flex-row items-center" style={{ gap: 8, paddingVertical: 4, flexWrap: 'wrap' }}>
        <If when={developerOpen()}>
          <Button
            testID="developer-open-window"
            label={dt().openWindow}
            disabled={busy()}
            onPress={() => toggle(true)}
          />
        </If>
        <Button
          testID="developer-install-guide"
          label={dt().debugGuide}
          onPress={() => guide.set(true)}
        />
      </View>
      <If when={error()}>{(message) => <Muted testID="developer-error">{message()}</Muted>}</If>
      <If when={guide()}>
        <InstallGuideDebug onClose={() => guide.set(false)} />
      </If>
    </View>
  );
}

/** Electron's Advanced Settings page: the install guide while Fast or Precise is chosen and not
 * ready, the chosen kernel's options, and its maintenance under Developer options. */
export function AdvancedPage() {
  void refreshEngines();
  return (
    <>
      <KernelInstallGuide />
      <Section title={st('modeSettings')} gap={20}>
        <If when={preferences().engine === 'pdf_inspector'} else={<KernelOptionsSection />}>
          <UltraFastFontRows />
        </If>
      </Section>
      <Section title={st('developerOptions')}>
        <DeveloperMode />
        <KernelMaintenance />
      </Section>
    </>
  );
}
