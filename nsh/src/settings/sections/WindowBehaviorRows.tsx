import { Text, View } from 'nsh';
import { display, setDisplay } from '../../aids/display';
import { WINDOW_MODES, type WindowMode } from '../../aids/display-options';
import { at } from '../../aids/strings';
import { colors } from '../../shell/theme';
import { Muted, palette, Row, Toggle } from '../controls';

/** A two-way segmented control, as Electron's `AppSegmentedControl`: the chosen segment is a pill
 * in the accent. */
function Segments(props: {
  testID: string;
  label: string;
  value: WindowMode;
  onChange: (value: WindowMode) => void;
}) {
  const title = (mode: WindowMode) => at(mode === 'tabs' ? 'windowModeTabs' : 'windowModeWindows');
  return (
    <View
      role="radiogroup"
      testID={props.testID}
      accessibilityLabel={props.label}
      class="flex-row"
      style={{
        height: 30,
        marginVertical: 8,
        padding: 2,
        borderRadius: 9,
        borderCurve: 'continuous',
        backgroundColor: palette().track,
      }}
    >
      {WINDOW_MODES.map((mode) => {
        const checked = () => props.value === mode;
        return (
          <View
            role="radio"
            testID={`${props.testID}-${mode}`}
            accessibilityLabel={title(mode)}
            accessibilityState={{ checked: checked() }}
            onPress={() => props.onChange(mode)}
            style={{
              minWidth: 70.5,
              paddingHorizontal: 8,
              borderRadius: 7,
              borderCurve: 'continuous',
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: checked() ? colors.accent : 'transparent',
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: '500',
                color: checked() ? '#ffffff' : colors.text,
              }}
            >
              {title(mode)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** Settings › General › Reading behavior (Electron's `ReadingBehaviorSettings.vue`): Open
 * documents in tabs or windows, then Reduce padding (pages without gutters or frames). */
export function WindowModeRows() {
  return (
    <>
      <Row label={at('windowMode')}>
        <Segments
          testID="setting-window-mode"
          label={at('windowMode')}
          value={display().windowMode}
          onChange={(mode) => setDisplay('windowMode', mode)}
        />
      </Row>
      <Muted>{at('windowModeHint')}</Muted>
    </>
  );
}

/** Electron's General › Reading behavior › Reduce padding (pages without gutters or frames). */
export function ReducePaddingRow() {
  return (
    <Row label={at('reducePadding')}>
      <Toggle
        testID="setting-reduce-padding"
        label={at('reducePadding')}
        checked={display().reducePadding}
        onChange={(checked) => setDisplay('reducePadding', checked)}
      />
    </Row>
  );
}

/** Reduce padding and Show paragraph boundaries, for after Optimize paragraph gaps. */
export function PaddingAndBoundaryRows() {
  return (
    <>
      <Row label={at('reducePadding')}>
        <Toggle
          testID="setting-reduce-padding"
          label={at('reducePadding')}
          checked={display().reducePadding}
          onChange={(checked) => setDisplay('reducePadding', checked)}
        />
      </Row>
      <Row label={at('showParagraphBoundaries')}>
        <Toggle
          testID="setting-paragraph-boundaries"
          label={at('showParagraphBoundaries')}
          checked={display().layoutVisible}
          onChange={(checked) => setDisplay('layoutVisible', checked)}
        />
      </Row>
    </>
  );
}
