import { colorScheme, Text, View } from 'nsh';
import { Popover } from 'nsh/base';
import type { EngineId } from '../backend';
import { PopUp } from '../settings/controls';
import { preferences, setPreference } from '../settings/preferences';
import { ChromeButton } from '../shell/ChromeButton';
import { symbols } from '../shell/symbols';
import { colors } from '../shell/theme';
import { engineAvailability } from './engines';
import {
  ignoreKernelFailure,
  ignoreKernelFailureForNow,
  kernelErrorVisible,
  kernelFailure,
  kernelFailureText,
  retryKernel,
} from './kernelFailure';
import { engineLabel } from './strings';

const ENGINES: EngineId[] = ['pdf_inspector', 'pdf_math_fast', 'pdf_math_precise'];

/** Electron's toolbar kernel group: the kernel pop-up while Settings › Appearance › Show kernel
 * switching shortcut is on (every kernel can be chosen, as in Electron, but not while a kernel
 * installs), and the "Translation failed." popover under a warning button while
 * the kernel in use fails. Pressing outside hides the popover for five minutes; "Don't prompt
 * again for this document" hides it for the document for good; Retry checks the kernel and
 * translates the failed pages again. */
export function KernelToolbarItems() {
  const busy = () => engineAvailability().installing !== null;
  return (
    <>
      <If when={preferences().showKernelToolbarShortcut}>
        <PopUp
          testID="toolbar-kernel"
          label={kernelFailureText('mode')}
          width={110}
          items={ENGINES.map((engine) => ({
            value: engine,
            title: engineLabel(engine),
            disabled: busy(),
          }))}
          value={preferences().engine}
          onChange={(value) => setPreference('engine', value as EngineId)}
        />
      </If>
      <If when={kernelErrorVisible() ? kernelFailure() : null}>
        {(failure) => (
          <Popover
            open
            onOpenChange={(event) => {
              if (!event.open) ignoreKernelFailureForNow();
            }}
            offset={12}
            margin={8}
            trigger={
              <ChromeButton
                lens
                testID="kernel-error-toggle"
                icon={symbols.bookClosed}
                label={kernelFailureText('failed')}
                color="#ff9f0a"
                expanded
                onPress={ignoreKernelFailureForNow}
              >
                <Text style={{ fontSize: 16, fontWeight: '700', color: '#ff9f0a' }}>!</Text>
              </ChromeButton>
            }
          >
            <View
              testID="kernel-error-popover"
              role="alert"
              accessibilityLabel={kernelFailureText('failed')}
              style={{
                width: 340,
                padding: 20,
                gap: 10,
                borderRadius: 22,
                borderWidth: 1,
                borderColor: colorScheme() === 'dark' ? '#ffffff26' : '#0000001a',
                backgroundColor: colorScheme() === 'dark' ? '#2c2c2e' : '#f7f7f9',
                boxShadow: '0 8px 28px rgba(0,0,0,0.09), 0 24px 64px rgba(0,0,0,0.12)',
              }}
            >
              <View class="flex-row items-center" style={{ gap: 10 }}>
                <Text style={{ fontSize: 22, color: '#ff9f0a' }}>⚠︎</Text>
                <View style={{ gap: 1 }}>
                  <Text
                    testID="kernel-error-title"
                    style={{ fontSize: 15, fontWeight: '600', color: colors.text }}
                  >
                    {kernelFailureText('failed')}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.secondary }}>
                    {engineLabel(failure().engine)}
                  </Text>
                </View>
              </View>
              <Text
                testID="kernel-error-message"
                style={{ fontSize: 13, lineHeight: 19, color: colors.text }}
              >
                {failure().message}
              </Text>
              <View class="flex-row justify-end" style={{ gap: 8 }}>
                <View
                  role="button"
                  testID="kernel-error-ignore"
                  accessibilityLabel={kernelFailureText('ignoreDocument')}
                  onPress={ignoreKernelFailure}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 5,
                    borderRadius: 7,
                    backgroundColor: colorScheme() === 'dark' ? '#ffffff1f' : '#0000000f',
                  }}
                >
                  <Text style={{ fontSize: 13, color: colors.text }}>
                    {kernelFailureText('ignoreDocument')}
                  </Text>
                </View>
                <View
                  role="button"
                  testID="kernel-error-retry"
                  accessibilityLabel={kernelFailureText('retry')}
                  accessibilityState={{ disabled: busy() }}
                  disabled={busy()}
                  onPress={() => void retryKernel()}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 5,
                    borderRadius: 7,
                    backgroundColor: colors.accent,
                    opacity: busy() ? 0.45 : 1,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: '600', color: '#ffffff' }}>
                    {kernelFailureText('retry')}
                  </Text>
                </View>
              </View>
            </View>
          </Popover>
        )}
      </If>
    </>
  );
}
