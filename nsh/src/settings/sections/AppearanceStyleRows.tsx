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
      style={{ width: 64, gap: 7, paddingVertical: 1 }}
    >
      <View
        style={{
          width: ICON_SIZE + 10,
          height: ICON_SIZE + 10,
          borderRadius: 10,
          borderCurve: 'continuous',
          borderWidth: 3,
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
          fontSize: 13,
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
      tooltip={name()}
      class="items-center justify-center"
      style={{ width: 31, height: 31 }}
    >
      <View
        style={{
          width: 31,
          height: 31,
          borderRadius: 15.5,
          borderCurve: 'continuous',
          borderWidth: 2,
          borderColor: checked() ? colors.accent : 'transparent',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 11,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: props.value === 'system' ? undefined : props.value,
            backgroundImage: props.value === 'system' ? SPECTRUM : undefined,
          }}
        />
      </View>
    </View>
  );
}

/** Settings › Appearance › Style beside the light and dark tiles (Electron's
 * `AppearanceSettings.vue`): the Dock icon (Dark Mode always shows Moonlight) and the accent
 * colour, whose System choice follows the system's accent; each a row with its label on the left
 * and the choices on the right, the colours as bare swatches named by their tooltips. */
export function AppearanceStyleRows() {
  refreshSystemAccentColor();
  return (
    <>
      <View
        class="flex-row items-start justify-between"
        style={{ gap: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: palette().divider }}
      >
        <Text style={{ paddingTop: 7, fontSize: 13, lineHeight: 20, color: colors.text }}>
          {at('appIcon')}
        </Text>
        <View
          role="radiogroup"
          testID="setting-app-icon"
          accessibilityLabel={at('appIcon')}
          class="flex-row justify-end"
          style={{ flexWrap: 'wrap', gap: 2, rowGap: 11.5, maxWidth: 396, flexShrink: 1 }}
        >
          {APP_ICON_IDS.map((id) => (
            <IconChoice id={id} />
          ))}
        </View>
      </View>
      <View
        class="flex-row items-center justify-between"
        style={{ gap: 16, paddingTop: 14, borderTopWidth: 1, borderTopColor: palette().divider }}
      >
        <Text style={{ fontSize: 13, color: colors.text }}>{at('color')}</Text>
        <View
          role="radiogroup"
          testID="setting-accent-color"
          accessibilityLabel={at('accentColor')}
          class="flex-row justify-end"
          style={{ flexWrap: 'wrap', gap: 2, flexShrink: 1 }}
        >
          {ACCENT_COLORS.map((value) => (
            <ColorChoice value={value} />
          ))}
        </View>
      </View>
    </>
  );
}
