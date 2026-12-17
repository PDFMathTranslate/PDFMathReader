import { Image, pixelRatio, resource, Text, View } from 'nsh';
import { AppShell } from 'pdf-native';
import { display, refreshSystemAccentColor, setDisplay } from '../../aids/display';
import { ACCENT_COLORS, APP_ICON_IDS, type AppIconId } from '../../aids/display-options';
import { type AidsKey, at } from '../../aids/strings';
import { colors } from '../../shell/theme';
import { palette } from '../controls';

const ICON_LABELS: Record<AppIconId, AidsKey> = {
  base: 'iconBase',
  warm: 'iconWarm',
  spring: 'iconSpring',
  hist: 'iconHist',
  tech: 'iconTech',
  moon: 'iconMoon',
  modern: 'iconModern',
  art: 'iconArt',
  zotero: 'iconZotero',
};

const COLOR_LABELS: Record<(typeof ACCENT_COLORS)[number], AidsKey> = {
  system: 'colorSystem',
  '#007aff': 'colorBlue',
  '#af52de': 'colorPurple',
  '#ff2d55': 'colorPink',
  '#ff3b30': 'colorRed',
  '#ff9500': 'colorOrange',
  '#ffcc00': 'colorYellow',
  '#34c759': 'colorGreen',
  '#8e8e93': 'colorGray',
  '#3d647a': 'colorSlateBlue',
};

/** The System swatch: Electron's spectrum ring. */
const SPECTRUM =
  'conic-gradient(#ff3b30, #ff9500, #ffcc00, #34c759, #5ac8fa, #007aff, #af52de, #ff2d55, #ff3b30)';

const ICON_SIZE = 44;

function IconChoice(props: { id: AppIconId }) {
  const preview = resource(
    () => Math.ceil(ICON_SIZE * pixelRatio()),
    (pixels) => AppShell.iconPreview(props.id, pixels).catch(() => null),
  );
  const checked = () => display().appIcon === props.id;
  return (
    <View
      role="radio"
      testID={`setting-app-icon-${props.id}`}
      accessibilityLabel={at(ICON_LABELS[props.id])}
      accessibilityState={{ checked: checked() }}
      onPress={() => setDisplay('appIcon', props.id)}
      class="items-center"
      style={{ width: 64, gap: 4, paddingVertical: 4 }}
    >
      <View
        style={{
          width: ICON_SIZE + 8,
          height: ICON_SIZE + 8,
          borderRadius: 14,
          borderWidth: 2,
          borderColor: checked() ? colors.accent : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <If when={preview()}>
          {(src) => <Image src={src() as string} style={{ width: ICON_SIZE, height: ICON_SIZE }} />}
        </If>
      </View>
      <Text
        class="truncate"
        style={{
          fontSize: 11,
          color: checked() ? colors.text : colors.secondary,
          fontWeight: checked() ? '600' : '400',
        }}
      >
        {at(ICON_LABELS[props.id])}
      </Text>
    </View>
  );
}

function ColorChoice(props: { value: (typeof ACCENT_COLORS)[number] }) {
  const checked = () => display().accentColor === props.value;
  const name = () => at(COLOR_LABELS[props.value]);
  return (
    <View
      role="radio"
      testID={`setting-accent-${props.value === 'system' ? 'system' : props.value.slice(1)}`}
      accessibilityLabel={at('accentColorOption', { name: name() })}
      accessibilityState={{ checked: checked() }}
      onPress={() => setDisplay('accentColor', props.value)}
      class="items-center"
      style={{ width: 54, gap: 4, paddingVertical: 2 }}
    >
      <View
        style={{
          width: 26,
          height: 26,
          borderRadius: 13,
          borderWidth: 2,
          borderColor: checked() ? colors.text : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: 18,
            height: 18,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: props.value === 'system' ? undefined : props.value,
            backgroundImage: props.value === 'system' ? SPECTRUM : undefined,
          }}
        />
      </View>
      <Text class="truncate" style={{ fontSize: 10, color: colors.secondary }}>
        {name()}
      </Text>
    </View>
  );
}

/** Settings › Appearance › Style beside the light and dark tiles (Electron's
 * `AppearanceSettings.vue`): the Dock icon (Dark Mode always shows Moonlight) and the accent
 * colour, whose System choice follows the system's accent. */
export function AppearanceStyleRows() {
  refreshSystemAccentColor();
  return (
    <>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, color: colors.text }}>{at('appIcon')}</Text>
        <View
          role="radiogroup"
          testID="setting-app-icon"
          accessibilityLabel={at('appIcon')}
          class="flex-row"
          style={{ flexWrap: 'wrap', gap: 4 }}
        >
          {APP_ICON_IDS.map((id) => (
            <IconChoice id={id} />
          ))}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, color: colors.text }}>{at('color')}</Text>
        <View
          role="radiogroup"
          testID="setting-accent-color"
          accessibilityLabel={at('accentColor')}
          class="flex-row"
          style={{ flexWrap: 'wrap', gap: 2 }}
        >
          {ACCENT_COLORS.map((value) => (
            <ColorChoice value={value} />
          ))}
        </View>
      </View>
    </>
  );
}
