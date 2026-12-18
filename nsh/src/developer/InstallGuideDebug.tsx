import { Scroll, signal, Text, untracked, View, windowSize } from 'nsh';
import { Dialog } from 'nsh/base';
import { Button, palette } from '../settings/controls';
import { InstallGuidePanel, type StepState } from '../settings/pages/KernelGuide';
import { colors } from '../shell/theme';
import { dt } from './strings';

type Scenario = 'pending' | 'complete' | 'failed';

/** Electron's simulated `request` steps take 700 ms each. */
const STEP_MS = 700;

/** Electron's Debug installation guide (`DeveloperOptions.vue`): the installation guide driven by
 * a stand-in for the backend that downloads and installs nothing. Not installed, Installed and
 * Failure start it over in that state; Failure makes the uv step fail. While a step runs, the
 * scenario buttons, Close and Escape wait for it. */
export function InstallGuideDebug(props: { onClose: () => void }) {
  const scenario = signal<Scenario>('pending');
  const uv = signal(false);
  const kernel = signal(false);
  const checked = signal(false);
  const working = signal<number | null>(null);
  const failure = signal<{ step: number; message: string } | null>(null);
  let run = 0;
  const reset = (next: Scenario) => {
    run++;
    scenario.set(next);
    uv.set(next === 'complete');
    kernel.set(next === 'complete');
    failure.set(null);
    working.set(null);
    checked.set(false);
    const current = run;
    setTimeout(() => current === run && checked.set(true), 0);
  };
  reset('pending');
  const wait = () => new Promise((resolve) => setTimeout(resolve, STEP_MS));
  const start = async () => {
    if (untracked(working) !== null) return;
    const current = run;
    failure.set(null);
    for (const step of [1, 2]) {
      if (step === 1 && untracked(uv)) continue;
      if (step === 2 && untracked(kernel)) continue;
      working.set(step);
      await wait();
      if (current !== run) return;
      if (untracked(scenario) === 'failed') {
        working.set(null);
        failure.set({ step, message: dt().simulatedFailure });
        return;
      }
      (step === 1 ? uv : kernel).set(true);
    }
    working.set(null);
  };
  const steps = (): StepState[] => {
    const states: StepState[] = [
      checked() ? 'complete' : 'working',
      working() === 1 ? 'working' : uv() ? 'complete' : 'pending',
      working() === 2 ? 'working' : kernel() ? 'complete' : 'pending',
      kernel() ? 'complete' : 'pending',
    ];
    const failed = failure();
    if (failed && working() === null) states[failed.step] = 'failed';
    return states;
  };
  const busy = () => working() !== null;
  const width = () => Math.min(560, windowSize().width - 40);
  const height = signal(0);
  return (
    <Dialog
      open
      animation="none"
      closeOnEscape={!busy()}
      closeOnBackdropPress={false}
      onOpenChange={({ open }) => !open && !untracked(busy) && props.onClose()}
      accessibilityLabel={dt().guideTitle}
      backdropStyle={{ backgroundColor: 'rgba(0,0,0,0.19)' }}
      style={{
        position: 'absolute',
        left: (windowSize().width - width()) / 2,
        top: Math.max(20, (windowSize().height - height()) / 2),
        width: width(),
        maxHeight: windowSize().height - 40,
        backgroundColor: 'transparent',
      }}
    >
      <Scroll
        testID="install-guide-debug"
        onLayout={(event) => height.set(event.bounds.size.height)}
        style={{
          maxHeight: windowSize().height - 40,
          borderRadius: 28,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().card,
          boxShadow: '0 24px 72px rgba(0,0,0,0.27), 0 4px 16px rgba(0,0,0,0.13)',
        }}
        contentStyle={{ padding: 24 }}
      >
        <Text role="header" style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>
          {dt().guideTitle}
        </Text>
        <Text style={{ marginTop: 8, fontSize: 12, color: colors.secondary }}>
          {dt().guideIntro}
        </Text>
        <View
          class="flex-row"
          style={{ gap: 8, marginTop: 20, marginBottom: 16, flexWrap: 'wrap' }}
        >
          <Button
            testID="install-guide-pending"
            label={dt().notInstalled}
            disabled={busy()}
            onPress={() => reset('pending')}
          />
          <Button
            testID="install-guide-complete"
            label={dt().installed}
            disabled={busy()}
            onPress={() => reset('complete')}
          />
          <Button
            testID="install-guide-failed"
            label={dt().failure}
            disabled={busy()}
            onPress={() => reset('failed')}
          />
        </View>
        <InstallGuidePanel
          testID="install-guide-debug-panel"
          steps={steps()}
          failed={failure()}
          busy={busy()}
          onStart={() => void start()}
        />
        <View class="flex-row justify-end" style={{ marginTop: 20 }}>
          <Button
            testID="install-guide-close"
            label={dt().close}
            disabled={busy()}
            onPress={props.onClose}
          />
        </View>
      </Scroll>
    </Dialog>
  );
}
