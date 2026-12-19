import { cleanup, colorScheme, Image, type JSX, signal, Text, View, type ViewRef } from 'nsh';
import { Input, Select, Slider, Switch } from 'nsh/base';
import popUpChevrons from '../../assets/symbols/pop-up-chevrons.svg';
import { uiDirection } from '../i18n/languages';
import type { createFocusGroup } from '../shell/focus-group';
import { colors } from '../shell/theme';
import { liquidGlass, transparencyReduced } from './preferences';
import { st } from './strings';

/** The Electron settings workspace's `--chrome*` tokens, and its opaque fills under Reduce
 * transparency. */
export const palette = () => ({
  ...colorsNow(),
  ...(transparencyReduced()
    ? colorScheme() === 'dark'
      ? { card: '#28282b', section: '#37373a' }
      : { card: '#fcfcfc', section: '#f4f4f4' }
    : {}),
});

const colorsNow = () =>
  colorScheme() === 'dark'
    ? {
        card: '#28282b',
        sidebar: '#303033',
        section: '#2d2d30',
        border: 'rgba(255,255,255,0.12)',
        divider: 'rgba(255,255,255,0.06)',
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
        divider: 'rgba(0,0,0,0.045)',
        control: '#ffffff',
        hover: 'rgba(0,0,0,0.055)',
        popup: '#ffffff',
        track: 'rgba(0,0,0,0.065)',
      };

export function Muted(props: { children: JSX.Element; testID?: string }) {
  return (
    <Text testID={props.testID} style={{ fontSize: 13, lineHeight: 20, color: colors.secondary }}>
      {props.children}
    </Text>
  );
}

/** A group of settings as the Electron settings window draws it, System Settings style: the
 * heading above its box (13-point semibold, inset 12, 10 points over it), the box with a 14 × 16
 * inset, corners that read as Electron's 18-point squircles, and a hairline shadow. With `rows`,
 * for a box of nothing but rows, the rows touch, 4 points in, and draw their own separators (`.settings-section > h3`, `.settings-section-body`
 * in `SettingsWorkspace.vue`). */
export function Section(props: {
  title: string;
  rows?: boolean;
  /** The heading's distance to the box, 10 unless given. */
  gap?: number;
  children: JSX.Element;
}) {
  return (
    <View role="group" accessibilityLabel={props.title} style={{ gap: props.gap ?? 10 }}>
      <Text
        role="header"
        style={{ fontSize: 13, fontWeight: '600', color: colors.text, paddingHorizontal: 12 }}
      >
        {props.title}
      </Text>
      <View
        style={{
          gap: props.rows ? 0 : 12,
          paddingHorizontal: 16,
          paddingVertical: props.rows ? 4 : 14,
          borderRadius: 10,
          borderCurve: 'continuous',
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().section,
          boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
        }}
      >
        {props.children}
      </View>
    </View>
  );
}

/** A setting: its label (and `caption` under it) on the left, its control on the right, 40 points
 * tall. In a `Section` of `rows` give `divided`: the row is 44 points tall, with a separator over
 * it when true (Electron's `.setting-row + .setting-row`). */
export function Row(props: {
  label: string;
  caption?: string;
  divided?: boolean;
  children: JSX.Element;
}) {
  return (
    <View
      class="flex-row items-center justify-between"
      style={{
        minHeight: props.divided === undefined ? 40 : 44,
        paddingVertical: props.caption ? 8 : 0,
        gap: 16,
        borderTopWidth: props.divided ? 1 : 0,
        borderTopColor: palette().divider,
      }}
    >
      <View class="flex-1" style={{ gap: 2 }}>
        <Text style={{ fontSize: 13, color: colors.text }}>{props.label}</Text>
        <If when={props.caption}>
          {(caption) => (
            <Text style={{ fontSize: 13, lineHeight: 18, color: colors.secondary }}>
              {caption()}
            </Text>
          )}
        </If>
      </View>
      {props.children}
    </View>
  );
}

export interface Choice {
  value: string;
  title: string;
  disabled?: boolean;
}

/** Electron's settings pop-up button over NSH's `Select`: the value in medium weight and the two
 * chevrons, as wide as they need up to `width`, without a fill until hovered. */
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
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().popup,
      }}
      itemClass="rounded-md corner-squircle px-2 py-1 text-[13px] focus:bg-[#007aff] focus:text-white selected:font-semibold disabled:opacity-40"
      itemStyle={{ color: colors.text }}
      trigger={
        <View
          class="flex-row items-center justify-end rounded-[7px] corner-squircle"
          hoverStyle={{ backgroundColor: palette().hover }}
          style={{ maxWidth: props.width ?? 420, height: 28, paddingHorizontal: 8, gap: 8 }}
        >
          <Text
            class="truncate"
            style={{ fontSize: 13, fontWeight: '500', flexShrink: 1, color: colors.text }}
          >
            {title()}
          </Text>
          <Image src={popUpChevrons} style={{ width: 7, height: 11, tintColor: colors.text }} />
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
        width: 54,
        height: 24,
        padding: 2,
        borderRadius: 12,
        borderCurve: 'continuous',
        backgroundColor: props.checked ? colors.accent : palette().track,
      }}
      thumbStyle={{
        width: 32,
        height: 20,
        borderRadius: 10,
        borderCurve: 'continuous',
        backgroundColor: liquidGlass() ? 'rgba(255,255,255,0.87)' : '#ffffff',
        transform: [{ translateX: props.checked ? (uiDirection() === 'rtl' ? -18 : 18) : 0 }],
      }}
    />
  );
}

const PREVIEW_BACKDROP: Record<string, string> = {
  light: 'linear-gradient(135deg, #b8d9ef 10%, #087cbc 45%, #34459c 65%, #9bd4df)',
  dark: 'linear-gradient(135deg, #514a9b, #182073 45%, #1660aa 60%, #161933)',
  system: 'linear-gradient(90deg, #73b9e0 50%, #302663 50%)',
};

/** Electron's `.appearance-preview` for Light, Dark and Auto: a window with an accent title strip
 * and, over its corner, a panel with the three window buttons, on the scheme's wallpaper. */
function AppearancePreview(props: { value: string }) {
  const dark = props.value === 'dark';
  const surface = {
    position: 'absolute',
    borderRadius: 4,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: dark ? 'rgba(255,255,255,0.19)' : 'rgba(255,255,255,0.5)',
    boxShadow: '0 2px 4px rgba(0,0,0,0.2)',
  } as const;
  const fill = dark ? 'rgba(34,35,40,0.93)' : 'rgba(244,244,244,0.91)';
  return (
    <View
      class="overflow-hidden"
      style={{
        width: 74,
        height: 50,
        borderRadius: 6,
        borderCurve: 'continuous',
        backgroundImage: PREVIEW_BACKDROP[props.value],
        boxShadow: '0 2px 5px rgba(0,0,0,0.13)',
      }}
    >
      <View
        style={{
          ...surface,
          backgroundColor: fill,
          top: 8,
          left: 6,
          width: 47,
          height: 29,
          padding: 4,
        }}
      >
        <View
          style={{
            height: 8,
            borderRadius: 2,
            borderCurve: 'continuous',
            backgroundColor: colors.accent,
          }}
        />
      </View>
      <View
        class="flex-row"
        style={{
          ...surface,
          right: -4,
          bottom: -4,
          width: 62,
          height: 30,
          padding: 9,
          gap: 4,
          backgroundColor: props.value === 'system' ? undefined : fill,
          backgroundImage:
            props.value === 'system'
              ? 'linear-gradient(90deg, #f4f4f4 50%, #222328 50%)'
              : undefined,
        }}
      >
        {['#ff6259', '#ffc12c', '#27c840'].map((color) => (
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 3.5,
              borderCurve: 'continuous',
              backgroundColor: color,
            }}
          />
        ))}
      </View>
    </View>
  );
}

/** A choice of a few tiles beside its label, as Electron's settings rows draw Mode and Appearance:
 * the label on the left; on the right 56-point icon tiles (or 74 × 50 window previews) 12 apart,
 * each in a 3-point accent ring while chosen, its title below in semibold. */
export function Tiles(props: {
  label: string;
  testID: string;
  options: { value: string; title: string; caption?: string; icon?: unknown; disabled?: boolean }[];
  value: string;
  onChange: (value: string) => void;
  /** Makes the tiles focusable, with these keys moving the choice. */
  arrows?: ReturnType<typeof createFocusGroup>;
}) {
  return (
    <View class="flex-row items-start justify-between" style={{ gap: 16, marginTop: -6 }}>
      <Text style={{ paddingTop: 12, fontSize: 13, lineHeight: 20, color: colors.text }}>
        {props.label}
      </Text>
      <View
        role="radiogroup"
        testID={props.testID}
        accessibilityLabel={props.label}
        class="flex-row justify-end"
        style={{ flexWrap: 'wrap', flexShrink: 1 }}
      >
        {props.options.map((option, index) => {
          const checked = () => props.value === option.value;
          const arrows = props.arrows;
          let node: ViewRef | undefined;
          if (arrows) cleanup(() => arrows.release(index, node));
          return (
            <View
              role="radio"
              {...(arrows
                ? {
                    focusable: true,
                    ref: (view: ViewRef) => {
                      node = view;
                      arrows.register(index, view);
                    },
                    ...arrows.focusHandlers(
                      () => index,
                      () => props.options.length,
                      (target) => {
                        if (!props.options[target].disabled)
                          props.onChange(props.options[target].value);
                      },
                    ),
                  }
                : {})}
              testID={`${props.testID}-${option.value}`}
              accessibilityLabel={option.title}
              accessibilityState={{ checked: checked(), disabled: option.disabled }}
              disabled={option.disabled}
              onPress={() => props.onChange(option.value)}
              class="items-center"
              style={{ gap: 3, opacity: option.disabled ? 0.45 : 1 }}
            >
              <View
                class="items-center justify-center"
                style={{
                  width: option.icon ? 68 : 86,
                  height: option.icon ? 68 : 62,
                  borderRadius: option.icon ? 12 : 10,
                  borderCurve: 'continuous',
                  borderWidth: 3,
                  borderColor: checked() ? colors.accent : 'transparent',
                }}
              >
                <If when={option.icon} else={<AppearancePreview value={option.value} />}>
                  <View
                    class="items-center justify-center"
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: 7,
                      borderCurve: 'continuous',
                      backgroundColor: palette().hover,
                    }}
                  >
                    <Image
                      src={option.icon as never}
                      style={{
                        width: 26,
                        height: 26,
                        tintColor: checked() ? colors.text : colors.secondary,
                      }}
                    />
                  </View>
                </If>
              </View>
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: checked() ? '600' : '400',
                  color: checked() ? colors.text : colors.secondary,
                }}
              >
                {option.title}
              </Text>
              {option.caption ? (
                <Text style={{ fontSize: 10, color: colors.secondary }}>{option.caption}</Text>
              ) : undefined}
            </View>
          );
        })}
      </View>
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
  /** The field under its label, as wide as the box (Electron's stacked fields). */
  stacked?: boolean;
}) {
  const draft = signal(props.value);
  const save = () => {
    if (draft() !== props.value) props.onSave(draft());
  };
  const field = () => (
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
        width: props.stacked ? '100%' : (props.width ?? 260),
        height: props.stacked ? 30 : 26,
        paddingHorizontal: 8,
        borderRadius: 7,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().control,
        fontSize: 13,
        color: colors.text,
      }}
    />
  );
  return (
    <If when={props.stacked} else={<Row label={props.label}>{field()}</Row>}>
      <View style={{ gap: 13 }}>
        <Text style={{ fontSize: 13, lineHeight: 20, color: colors.text }}>{props.label}</Text>
        {field()}
      </View>
    </If>
  );
}

/** The settings sliders' look, as Electron draws them: a 6-point track and a 20 × 16 borderless
 * thumb with a soft shadow. */
export function sliderStyles() {
  return {
    trackStyle: { height: 20, justifyContent: 'center' },
    indicatorStyle: {
      height: 6,
      borderRadius: 3,
      borderCurve: 'continuous',
      backgroundColor: palette().track,
    },
    rangeStyle: { borderRadius: 3, borderCurve: 'continuous', backgroundColor: colors.accent },
    thumbStyle: {
      width: 20,
      height: 16,
      borderRadius: 8,
      borderCurve: 'continuous',
      backgroundColor: '#ffffff',
      boxShadow: '0 1px 4px rgba(0,0,0,0.12)',
    },
  } as const;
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
        {...sliderStyles()}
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
        borderCurve: 'continuous',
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
