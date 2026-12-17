import { colorScheme, signal, Text, View, windowSize } from 'nsh';
import { Popover } from 'nsh/base';
import iphone from '../../assets/symbols/iphone.png';
import { at } from '../aids/strings';
import { ChromeButton } from '../shell/ChromeButton';
import { uiLanguage } from '../shell/strings';
import { toolbarHeight } from '../session';
import { CORNER_MARGIN, cornerAnchor } from '../shell/corner-anchor';
import { colors } from '../shell/theme';
import { Icon } from '../ui';
import { type CompanionConnection, companionConnections } from './companion';

/** A time as Electron's popover shows it: medium date, short time; a dash when unknown. */
export function connectionTime(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '—';
  try {
    return new Intl.DateTimeFormat(uiLanguage(), {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

function Field(props: { label: string; value: string }) {
  return (
    <View class="flex-row" style={{ gap: 8 }}>
      <Text style={{ width: 92, fontSize: 12, color: colors.secondary }}>{props.label}</Text>
      <Text style={{ flex: 1, fontSize: 12, color: colors.text, numberOfLines: 1 }}>
        {props.value}
      </Text>
    </View>
  );
}

function Device(props: { connection: () => CompanionConnection }) {
  const connection = () => props.connection();
  return (
    <View
      testID={`companion-device-${connection().id}`}
      style={{ gap: 6, paddingVertical: 8, borderTopWidth: 1, borderColor: 'rgba(0,0,0,0.08)' }}
    >
      <View class="flex-row items-center justify-between" style={{ gap: 8 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
          {connection().name || at('companionRemoteDevice')}
        </Text>
        <View class="flex-row items-center" style={{ gap: 5 }}>
          <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#34c759' }} />
          <Text style={{ fontSize: 12, color: colors.secondary }}>
            {connection().activeJobs ? at('companionTranslating') : at('companionConnected')}
          </Text>
        </View>
      </View>
      <If when={connection().address}>
        <Field label={at('companionDeviceAddress')} value={connection().address} />
      </If>
      <If when={connection().userAgent}>
        <Field label={at('companionClient')} value={connection().userAgent} />
      </If>
      <Field label={at('companionConnectedAt')} value={connectionTime(connection().connectedAt)} />
      <Field
        label={at('companionLastActive')}
        value={connectionTime(connection().lastSeenAt || connection().connectedAt)}
      />
    </View>
  );
}

/** Electron's `CompanionConnections`: while devices use the shared kernels, a toolbar button
 * (an iPhone with a green dot) opens the list of connected devices with each one's address,
 * client, and when it connected and was last active. Nothing shows without a device. The list
 * sits where Electron pins `.companion-connections-popover`: 10 points under the toolbar and 14
 * from the window's right edge, up to 340 points wide (`cornerAnchor`). */
export function CompanionConnectionsButton() {
  const open = signal(false);
  return (
    <If when={companionConnections().length}>
      <Popover
        open={open()}
        onOpenChange={(event) => {
          if (event.reason !== 'triggerPress') open.set(event.open);
        }}
        anchor={cornerAnchor() ?? undefined}
        placement="bottom"
        align="end"
        offset={cornerAnchor() ? 0 : 6}
        margin={CORNER_MARGIN}
        trigger={
          <ChromeButton
            testID="companion-connections"
            icon={iphone}
            label={at('companionDevicesButton')}
            lens
            expanded={open()}
            onPress={() => open.set(!open())}
          >
            <View style={{ width: 20, height: 20 }}>
              <Icon src={iphone} size={20} />
              <View
                style={{
                  position: 'absolute',
                  right: -3,
                  bottom: -1,
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: '#34c759',
                }}
              />
            </View>
          </ChromeButton>
        }
      >
        <View
          testID="companion-connections-popover"
          accessibilityLabel={at('companionDevices')}
          style={{
            width: Math.min(340, windowSize().width - 28),
            maxHeight: windowSize().height - toolbarHeight() - 24,
            padding: 14,
            gap: 10,
            borderRadius: 15,
            backgroundColor: colorScheme() === 'dark' ? '#2c2c2e' : '#ffffff',
            boxShadow: '0 8px 24px rgba(0,0,0,0.18)',
          }}
        >
          <View class="flex-row items-center justify-between" style={{ paddingBottom: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {at('companionDevices')}
            </Text>
            <View
              role="button"
              testID="companion-connections-close"
              accessibilityLabel={at('companionDevicesClose')}
              onPress={() => open.set(false)}
              class="items-center justify-center"
              style={{ width: 26, height: 26, borderRadius: 6 }}
            >
              <Text style={{ fontSize: 15, color: colors.secondary }}>×</Text>
            </View>
          </View>
          <Each of={companionConnections()} key={(connection) => connection.id}>
            {(connection) => <Device connection={connection} />}
          </Each>
        </View>
      </Popover>
    </If>
  );
}
