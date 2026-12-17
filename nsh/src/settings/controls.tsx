import { colorScheme, Image, type JSX, signal, Text, View } from 'nsh';
import { Input, Select, Slider, Switch } from 'nsh/base';
import { symbols } from '../shell/symbols';
import { colors } from '../shell/theme';
import { st } from './strings';

/** The Electron settings workspace's `--chrome*` tokens. */
export const palette = () =>
  colorScheme() === 'dark'
    ? {
        card: '#28282b',
        sidebar: '#303033',
        section: '#2d2d30',
        border: 'rgba(255,255,255,0.12)',
        control: 'rgba(255,255,255,0.1)',
        hover: 'rgba(255,255,255,0.09)',
        popup: '#323235',
        track: 'rgba(255,255,255,0.22)',
      }
    : {
        card: '#f7f7f9',
        sidebar: '#ececee',
        section: '#f2f2f4',
        border: 'rgba(0,0,0,0.095)',
        control: '#ffffff',
        hover: 'rgba(0,0,0,0.055)',
        popup: '#ffffff',
        track: 'rgba(0,0,0,0.14)',
      };

export function Muted(props: { children: JSX.Element; testID?: string }) {
  return (
    <Text testID={props.testID} style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>
      {props.children}
    </Text>
  );
}

export function Section(props: { title: string; children: JSX.Element }) {
  return (
    <View
      role="group"
      accessibilityLabel={props.title}
      style={{
        gap: 12,
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().section,
      }}
    >
      <Text role="header" style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
        {props.title}
      </Text>
      {props.children}
    </View>
  );
}

export function Row(props: { label: string; children: JSX.Element }) {
  return (
    <View class="flex-row items-center justify-between" style={{ minHeight: 32, gap: 16 }}>
      <Text class="flex-1" style={{ fontSize: 13, color: colors.text }}>
        {props.label}
      </Text>
      {props.children}
    </View>
  );
}

export interface Choice {
  value: string;
  title: string;
  disabled?: boolean;
}

/** An AppKit-style pop-up button over NSH's `Select`. */
export function PopUp(props: {
  testID: string;
  label: string;
  items: Choice[];
  value: string;
  onChange: (value: string) => void;
  searchable?: boolean;
  width?: number;
}) {
  const title = () => props.items.find((item) => item.value === props.value)?.title ?? '';
  return (
    <Select
      testID={props.testID}
      items={props.items}
      value={props.value}
      onChange={({ value }) => value !== null && props.onChange(value)}
      accessibilityLabel={props.label}
      searchable={props.searchable}
      searchPlaceholder={props.searchable ? st('searchLanguages') : undefined}
      offset={4}
      popupStyle={{
        maxHeight: 360,
        padding: 4,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().popup,
      }}
      itemClass="rounded-md px-2 py-1 text-[13px] focus:bg-[#007aff] focus:text-white selected:font-semibold disabled:opacity-40"
      itemStyle={{ color: colors.text }}
      trigger={
        <View
          class="flex-row items-center justify-between rounded-[7px] px-2.5"
          style={{
            width: props.width ?? 260,
            height: 26,
            gap: 8,
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: palette().control,
          }}
        >
          <Text class="flex-1 truncate" style={{ fontSize: 13, color: colors.text }}>
            {title()}
          </Text>
          <Image
            src={symbols.chevronDown}
            style={{ width: 10, height: 10, tintColor: colors.secondary }}
          />
        </View>
      }
    />
  );
}

export function Toggle(props: {
  testID: string;
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Switch
      testID={props.testID}
      checked={props.checked}
      onChange={({ checked }) => props.onChange(checked)}
      accessibilityLabel={props.label}
      trackStyle={{
        width: 38,
        height: 22,
        padding: 2,
        borderRadius: 11,
        backgroundColor: props.checked ? colors.accent : palette().track,
      }}
      thumbStyle={{
        width: 18,
        height: 18,
        borderRadius: 9,
        backgroundColor: '#ffffff',
        transform: [{ translateX: props.checked ? 16 : 0 }],
      }}
    />
  );
}

/** A row of tiles that act as radio buttons, as Electron's kernel and
 * appearance pickers. */
export function Tiles(props: {
  label: string;
  testID: string;
  options: { value: string; title: string; caption?: string; icon?: unknown; disabled?: boolean }[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <View
      role="radiogroup"
      testID={props.testID}
      accessibilityLabel={props.label}
      class="flex-row"
      style={{ gap: 10 }}
    >
      {props.options.map((option) => {
        const checked = () => props.value === option.value;
        return (
          <View
            role="radio"
            testID={`${props.testID}-${option.value}`}
            accessibilityLabel={option.title}
            accessibilityState={{ checked: checked(), disabled: option.disabled }}
            disabled={option.disabled}
            onPress={() => props.onChange(option.value)}
            class="flex-1 items-center justify-center"
            style={{
              minHeight: 64,
              gap: 4,
              paddingVertical: 10,
              borderRadius: 12,
              borderWidth: 2,
              borderColor: checked() ? colors.accent : palette().border,
              backgroundColor: palette().control,
              opacity: option.disabled ? 0.45 : 1,
            }}
          >
            {option.icon ? (
              <Image
                src={option.icon as never}
                style={{
                  width: 18,
                  height: 18,
                  tintColor: checked() ? colors.accent : colors.secondary,
                }}
              />
            ) : undefined}
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {option.title}
            </Text>
            {option.caption ? (
              <Text style={{ fontSize: 11, color: colors.secondary }}>{option.caption}</Text>
            ) : undefined}
          </View>
        );
      })}
    </View>
  );
}

/** A text field that keeps a draft and saves it when it loses focus or on Return, so typing does
 * not act at each key. */
export function TextField(props: {
  testID: string;
  label: string;
  value: string;
  onSave: (value: string) => void;
  placeholder?: string;
  masked?: boolean;
  width?: number;
}) {
  const draft = signal(props.value);
  const save = () => {
    if (draft() !== props.value) props.onSave(draft());
  };
  return (
    <Row label={props.label}>
      <Input
        testID={props.testID}
        value={draft()}
        onChange={({ value }) => draft.set(value)}
        onBlur={save}
        onSubmit={save}
        masked={props.masked}
        placeholder={props.placeholder}
        accessibilityLabel={props.label}
        autoCapitalize="none"
        autoCorrect={false}
        style={{
          width: props.width ?? 260,
          height: 26,
          paddingHorizontal: 8,
          borderRadius: 7,
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().control,
          fontSize: 13,
          color: colors.text,
        }}
      />
    </Row>
  );
}

/** A labelled slider with its value shown at the right, as Electron's crop and parallelism
 * sliders. */
export function SettingsSlider(props: {
  testID: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <View style={{ gap: 6, opacity: props.disabled ? 0.45 : 1 }}>
      <View class="flex-row justify-between">
        <Text style={{ fontSize: 13, color: colors.text }}>{props.label}</Text>
        <Text testID={`${props.testID}-value`} style={{ fontSize: 13, color: colors.secondary }}>
          {props.format ? props.format(props.value) : String(props.value)}
        </Text>
      </View>
      <Slider
        testID={props.testID}
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        disabled={props.disabled}
        onChange={({ value }) => props.onChange(value as number)}
        accessibilityLabel={props.label}
        trackStyle={{ height: 20, justifyContent: 'center' }}
        indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: palette().track }}
        rangeStyle={{ borderRadius: 2, backgroundColor: colors.accent }}
        thumbStyle={{
          width: 20,
          height: 20,
          borderRadius: 10,
          backgroundColor: '#ffffff',
          borderWidth: 1,
          borderColor: 'rgba(0,0,0,0.18)',
        }}
      />
    </View>
  );
}

/** A push button in the settings' control style. */
export function Button(props: {
  testID: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      class="items-center justify-center"
      hoverStyle={{ backgroundColor: palette().hover }}
      style={{
        minHeight: 24,
        paddingHorizontal: 10,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().control,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ fontSize: 12, color: colors.text }}>{props.label}</Text>
    </View>
  );
}

/** A hint under a switch, shown at a sub-option's indent. */
export function SubOption(props: { children: JSX.Element }) {
  return <View style={{ paddingLeft: 18, gap: 8 }}>{props.children}</View>;
}
