import {
  colorScheme,
  Image,
  type JSX,
  keymap,
  linkedSignal,
  reduceMotion,
  Scroll,
  signal,
  Text,
  View,
  windowSize,
} from 'nsh';
import { Dialog, Input, Select, Slider, Switch } from 'nsh/base';
import boltFill from '../../assets/symbols/bolt-fill@2x.png';
import bookClosedFill from '../../assets/symbols/character-book-closed-fill@2x.png';
import circleLefthalf from '../../assets/symbols/circle-lefthalf-filled@2x.png';
import gauge from '../../assets/symbols/gauge-with-dots-needle-67percent@2x.png';
import gearshapeFill from '../../assets/symbols/gearshape-fill@2x.png';
import infoCircleFill from '../../assets/symbols/info-circle-fill@2x.png';
import keyboard from '../../assets/symbols/keyboard@2x.png';
import network from '../../assets/symbols/network@2x.png';
import sparkles from '../../assets/symbols/sparkles@2x.png';
import { settingsOpen, toolbarHeight } from '../session';
import { symbols } from '../shell/symbols';
import { colors } from '../shell/theme';
import {
  APPEARANCES,
  DOCUMENT_OPEN_MODES,
  ENGINES,
  INTERACTION_MODES,
  INTERFACE_LANGUAGES,
  keychainError,
  LANGUAGES,
  MAX_PARALLEL,
  MIN_PARALLEL,
  type OpenAISettings,
  preferences,
  SERVICES,
  type Service,
  setOpenAI,
  setPreference,
  SUPPORTED_INTERACTION_MODES,
  SUPPORTED_SERVICES,
  SUPPORTED_TRANSLATION_MODES,
  TRANSLATION_MODES,
} from './preferences';
import { shortcutGroups } from './shortcuts';
import { type SettingsKey, st } from './strings';
import { slow } from '../shell/motion';
import { engineAvailability, engineSelectable, installEngine } from '../translation/engines';
import { PANEL_OUT_MS, panelMotion } from '../ui-glass';

const SECTIONS = [
  { id: 'general', label: 'general', icon: gearshapeFill, tile: '#959599' },
  { id: 'appearance', label: 'appearance', icon: circleLefthalf, tile: '#1f1f21' },
  { id: 'translation', label: 'translationBehavior', icon: bookClosedFill, tile: '#0a8cff' },
  { id: 'providers', label: 'providers', icon: network, tile: '#0a8cff' },
  { id: 'shortcuts', label: 'shortcuts', icon: keyboard, tile: '#68686d' },
  { id: 'about', label: 'about', icon: infoCircleFill, tile: '#7257fa' },
] as const;
type SectionId = (typeof SECTIONS)[number]['id'];

/** The category shown, kept while the app runs as Electron keeps it. */
export const settingsSection = signal<SectionId>('general');

const ENGINE_TILES = {
  pdf_inspector: { mode: 'speed', name: 'ultraFast', icon: boltFill },
  pdf_math_fast: { mode: 'balance', name: 'fast', icon: gauge },
  pdf_math_precise: { mode: 'quality', name: 'precise', icon: sparkles },
} as const;

const SERVICE_LABELS: Record<Service, SettingsKey> = {
  auto: 'serviceAuto',
  'siliconflow-free': 'siliconflow-free',
  'apple-local': 'apple-local',
  openai: 'openai',
  'chatgpt-subscription': 'chatgpt-subscription',
};

const MODE_LABELS = { full: 'full', reading: 'reading', 'reading-ahead': 'readingAhead' } as const;
const OPEN_LABELS = {
  translation: 'openTranslation',
  original: 'openOriginal',
  manual: 'openManual',
} as const;
const INTERACTION_LABELS = { reading: 'readingMode', comparison: 'comparisonMode' } as const;
const APPEARANCE_LABELS = { light: 'light', dark: 'dark', system: 'auto' } as const;
/** The interface languages by their own names, as Electron's language pop-up lists them. */
const INTERFACE_LANGUAGE_TITLES = { zh: '简体中文', en: 'English' } as const;

/** The Electron settings workspace's `--chrome*` tokens. */
const palette = () =>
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

function Muted(props: { children: JSX.Element; testID?: string }) {
  return (
    <Text testID={props.testID} style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>
      {props.children}
    </Text>
  );
}

function Section(props: { title: string; children: JSX.Element }) {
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

function Row(props: { label: string; children: JSX.Element }) {
  return (
    <View class="flex-row items-center justify-between" style={{ minHeight: 32, gap: 16 }}>
      <Text class="flex-1" style={{ fontSize: 13, color: colors.text }}>
        {props.label}
      </Text>
      {props.children}
    </View>
  );
}

interface Choice {
  value: string;
  title: string;
  disabled?: boolean;
}

/** An AppKit-style pop-up button over NSH's `Select`. */
function PopUp(props: {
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

function Toggle(props: {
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
function Tiles(props: {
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

function ParallelSlider(props: {
  testID: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  const marks = [
    { level: 1, label: st('parallelOff') },
    { level: 4, label: st('parallelMedium') },
    { level: 12, label: st('parallelMore') },
  ];
  const left = (level: number) =>
    `${((level - MIN_PARALLEL) / (MAX_PARALLEL - MIN_PARALLEL)) * 100}%` as `${number}%`;
  return (
    <View style={{ gap: 6 }}>
      <View class="flex-row justify-between">
        <Text style={{ fontSize: 13, color: colors.text }}>{props.label}</Text>
        <Text testID={`${props.testID}-value`} style={{ fontSize: 13, color: colors.secondary }}>
          {String(props.value)}
        </Text>
      </View>
      <Slider
        testID={props.testID}
        value={props.value}
        min={MIN_PARALLEL}
        max={MAX_PARALLEL}
        step={1}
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
      <View style={{ height: 14 }}>
        {marks.map((mark) => (
          <Text
            style={{
              position: 'absolute',
              left: left(mark.level),
              transform: [
                {
                  translateX:
                    mark.level === MIN_PARALLEL ? 0 : mark.level === MAX_PARALLEL ? -36 : -14,
                },
              ],
              fontSize: 11,
              color: colors.secondary,
            }}
          >
            {mark.label}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** A text field that saves when it loses focus or on Return, so typing a
 * model name does not restart translation at each key. */
function Field(props: {
  testID: string;
  label: string;
  field: keyof OpenAISettings;
  placeholder: string;
  masked?: boolean;
}) {
  const draft = signal(preferences().openai[props.field]);
  const save = () => {
    if (draft() !== preferences().openai[props.field]) setOpenAI(props.field, draft());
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
          width: 260,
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

type PythonEngine = Exclude<(typeof ENGINES)[number], 'pdf_inspector'>;

/** What a Python kernel's row says: installing, installed (with its version), not installed (with
 * the backend's reason), or still being checked. */
function kernelStatus(id: PythonEngine): string {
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

/** The Fast and Precise kernels' install state, each with Install while it is not available. */
function KernelInstalls() {
  const python = ENGINES.filter((engine): engine is PythonEngine => engine !== 'pdf_inspector');
  return (
    <View style={{ gap: 6 }}>
      {python.map((id) => (
        <Row label={`${st(ENGINE_TILES[id].mode)} · ${st(ENGINE_TILES[id].name)}`}>
          <View class="flex-row items-center" style={{ gap: 10 }}>
            <Text testID={`engine-status-${id}`} style={{ fontSize: 12, color: colors.secondary }}>
              {kernelStatus(id)}
            </Text>
            <If when={!engineAvailability().engines[id]?.available}>
              <View
                role="button"
                testID={`engine-install-${id}`}
                accessibilityLabel={`${st('kernelInstall')} ${st(ENGINE_TILES[id].name)}`}
                accessibilityState={{ disabled: !!engineAvailability().installing }}
                disabled={!!engineAvailability().installing}
                onPress={() => void installEngine(id).catch(() => undefined)}
                class="items-center justify-center"
                hoverStyle={{ backgroundColor: palette().hover }}
                style={{
                  minHeight: 24,
                  paddingHorizontal: 10,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: palette().border,
                  backgroundColor: palette().control,
                  opacity: engineAvailability().installing ? 0.45 : 1,
                }}
              >
                <Text style={{ fontSize: 12, color: colors.text }}>{st('kernelInstall')}</Text>
              </View>
            </If>
          </View>
        </Row>
      ))}
      <If when={engineAvailability().error}>
        {(error) => (
          <Text testID="engine-error" style={{ fontSize: 12, color: '#d92d20' }}>
            {st('kernelInstallFailed', { error: error() })}
          </Text>
        )}
      </If>
    </View>
  );
}

function GeneralPage() {
  return (
    <>
      <Section title={st('kernelMode')}>
        <Tiles
          testID="setting-engine"
          label={st('mode')}
          value={preferences().engine}
          onChange={(value) => setPreference('engine', value as never)}
          options={ENGINES.map((engine) => ({
            value: engine,
            title: st(ENGINE_TILES[engine].mode),
            caption: st(ENGINE_TILES[engine].name),
            icon: ENGINE_TILES[engine].icon,
            disabled: !engineSelectable(engine),
          }))}
        />
        <KernelInstalls />
        <Muted>{st('kernelInstallNote')}</Muted>
      </Section>
      <Section title={st('interaction')}>
        <Row label={st('documentOpenMode')}>
          <PopUp
            testID="setting-document-open-mode"
            label={st('documentOpenMode')}
            value={preferences().documentOpenMode}
            onChange={(value) => setPreference('documentOpenMode', value as never)}
            items={DOCUMENT_OPEN_MODES.map((mode) => ({
              value: mode,
              title: st(OPEN_LABELS[mode]),
            }))}
          />
        </Row>
        <Row label={st('interactionMode')}>
          <PopUp
            testID="setting-interaction-mode"
            label={st('interactionMode')}
            value={preferences().interactionMode}
            onChange={(value) => setPreference('interactionMode', value as never)}
            items={INTERACTION_MODES.map((mode) => ({
              value: mode,
              title: st(INTERACTION_LABELS[mode]),
              disabled: !SUPPORTED_INTERACTION_MODES.includes(mode),
            }))}
          />
        </Row>
      </Section>
    </>
  );
}

function AppearancePage() {
  return (
    <>
      <Section title={st('appearance')}>
        <Tiles
          testID="setting-appearance"
          label={st('appearance')}
          value={preferences().appearance}
          onChange={(value) => setPreference('appearance', value as never)}
          options={APPEARANCES.map((appearance) => ({
            value: appearance,
            title: st(APPEARANCE_LABELS[appearance]),
          }))}
        />
      </Section>
      <Section title={st('interface')}>
        <Row label={st('interfaceLanguage')}>
          <PopUp
            testID="setting-interface-language"
            label={st('interfaceLanguage')}
            value={preferences().interfaceLanguage}
            onChange={(value) => setPreference('interfaceLanguage', value as never)}
            items={INTERFACE_LANGUAGES.map((language) => ({
              value: language,
              title:
                language === 'system' ? st('systemLanguage') : INTERFACE_LANGUAGE_TITLES[language],
            }))}
          />
        </Row>
      </Section>
      <Section title={st('effects')}>
        <Row label={st('liquidGlass')}>
          <Toggle
            testID="setting-liquid-glass"
            label={st('liquidGlass')}
            checked={preferences().interfaceStyle === 'liquid-glass'}
            onChange={(checked) =>
              setPreference('interfaceStyle', checked ? 'liquid-glass' : 'default')
            }
          />
        </Row>
        <Muted>{st('liquidGlassDescription')}</Muted>
        <Row label={st('reduceTransparency')}>
          <Toggle
            testID="setting-reduce-transparency"
            label={st('reduceTransparency')}
            checked={preferences().reduceTransparency}
            onChange={(checked) => setPreference('reduceTransparency', checked)}
          />
        </Row>
      </Section>
    </>
  );
}

function TranslationPage() {
  const languages = LANGUAGES.map((language) => ({ value: language.name, title: language.label }));
  return (
    <>
      <Section title={st('languageSection')}>
        <Row label={st('sourceLanguage')}>
          <PopUp
            testID="setting-source-language"
            label={st('sourceLanguage')}
            value={preferences().sourceLanguage}
            onChange={(value) => setPreference('sourceLanguage', value)}
            items={languages}
            searchable
          />
        </Row>
        <Row label={st('translateInto')}>
          <PopUp
            testID="setting-target-language"
            label={st('translateInto')}
            value={preferences().targetLanguage}
            onChange={(value) => setPreference('targetLanguage', value)}
            items={languages}
            searchable
          />
        </Row>
      </Section>
      <Section title={st('behaviorSection')}>
        <Row label={st('translationMode')}>
          <PopUp
            testID="setting-translation-mode"
            label={st('translationMode')}
            width={320}
            value={preferences().translationMode}
            onChange={(value) => setPreference('translationMode', value as never)}
            items={TRANSLATION_MODES.map((mode) => ({
              value: mode,
              title: st(MODE_LABELS[mode]),
              disabled: !SUPPORTED_TRANSLATION_MODES.includes(mode),
            }))}
          />
        </Row>
        <Muted testID="translation-mode-description">
          {preferences().translationMode === 'reading'
            ? st('readingDescription')
            : st('readingAheadDescription')}
        </Muted>
        <Row label={st('reuseTranslations')}>
          <Toggle
            testID="setting-reuse-translations"
            label={st('reuseTranslations')}
            checked={preferences().reuseTranslations}
            onChange={(checked) => setPreference('reuseTranslations', checked)}
          />
        </Row>
        <Muted>{st('reuseTranslationsDescription')}</Muted>
      </Section>
      <Section title={st('parallelSection')}>
        <ParallelSlider
          testID="setting-page-concurrency"
          label={st('parallelPages')}
          value={preferences().pageConcurrency}
          onChange={(value) => setPreference('pageConcurrency', value)}
        />
        <ParallelSlider
          testID="setting-concurrency"
          label={st('parallelTranslations')}
          value={preferences().concurrency}
          onChange={(value) => setPreference('concurrency', value)}
        />
      </Section>
    </>
  );
}

function ProvidersPage() {
  const description = () =>
    preferences().service === 'auto'
      ? st('autoDescription')
      : preferences().service === 'apple-local'
        ? st('appleDescription')
        : null;
  return (
    <Section title={st('translationService')}>
      <View role="radiogroup" accessibilityLabel={st('translationService')} style={{ gap: 2 }}>
        {SERVICES.map((service) => {
          const checked = () => preferences().service === service;
          const disabled = !SUPPORTED_SERVICES.includes(service);
          return (
            <View
              role="radio"
              testID={`setting-service-${service}`}
              accessibilityLabel={st(SERVICE_LABELS[service])}
              accessibilityState={{ checked: checked(), disabled }}
              disabled={disabled}
              onPress={() => setPreference('service', service)}
              class="flex-row items-center rounded-[8px] px-2"
              style={{
                minHeight: 30,
                gap: 10,
                opacity: disabled ? 0.45 : 1,
                backgroundColor: checked() ? palette().hover : 'transparent',
              }}
            >
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 8,
                  borderWidth: checked() ? 5 : 1,
                  borderColor: checked() ? colors.accent : colors.tertiary,
                  backgroundColor: palette().control,
                }}
              />
              <Text style={{ fontSize: 13, color: colors.text }}>
                {st(SERVICE_LABELS[service])}
              </Text>
            </View>
          );
        })}
      </View>
      <If when={description()}>{(text) => <Muted>{text()}</Muted>}</If>
      <If when={preferences().service === 'openai'}>
        <View testID="openai-fields" style={{ gap: 8 }}>
          <Field
            testID="setting-openai-key"
            label={st('apiKey')}
            field="key"
            placeholder={st('apiKeyPlaceholder')}
            masked
          />
          <Field
            testID="setting-openai-model"
            label={st('model')}
            field="model"
            placeholder="gpt-4.1-mini"
          />
          <Field
            testID="setting-openai-base-url"
            label={st('baseUrl')}
            field="baseUrl"
            placeholder="https://api.openai.com/v1"
          />
          <If
            when={keychainError()}
            else={<Muted testID="openai-key-storage">{st('apiKeyKeychain')}</Muted>}
          >
            {(error) => (
              <Text
                testID="openai-key-error"
                role="alert"
                style={{
                  fontSize: 12,
                  lineHeight: 18,
                  color: colorScheme() === 'dark' ? '#ff6961' : '#d92d20',
                }}
              >
                {st('keychainFailed', { error: error() })}
              </Text>
            )}
          </If>
        </View>
      </If>
    </Section>
  );
}

/** A keystroke as the menus show it (⌘⇧T), for each key of an entry. */
function keysLabel(keys: string[], range = false): string {
  return keys.map((key) => keymap.label(key)).join(range ? ' – ' : ' / ');
}

/** Electron's Keyboard Shortcuts page, read-only: the shortcuts are fixed in this build. */
function ShortcutsPage() {
  return (
    <>
      <Muted>{st('shortcutsDescription')}</Muted>
      {shortcutGroups().map((group) => (
        <Section title={group.title}>
          {group.entries.map((entry) => (
            <Row label={entry.label}>
              <Text
                testID={`shortcut-${entry.keys[0]}`}
                style={{
                  fontSize: 13,
                  color: colors.secondary,
                  fontVariant: ['tabular-nums'],
                }}
              >
                {keysLabel(entry.keys, entry.range)}
              </Text>
            </Row>
          ))}
        </Section>
      ))}
    </>
  );
}

function AboutPage() {
  return (
    <Section title={st('about')}>
      <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>PDFMathReader</Text>
      <Muted>{`${st('version')} 0.1.0 (NSH)`}</Muted>
      <Text style={{ fontSize: 13, color: colors.accent }}>
        https://github.com/PDFMathTranslate/PDFMathReader
      </Text>
    </Section>
  );
}

/** What translations are made with now, under the categories: kernel ·
 * service · target language, as Electron's sidebar shows it. */
function summary(): string {
  const prefs = preferences();
  const language = LANGUAGES.find((entry) => entry.name === prefs.targetLanguage)?.label;
  return `${st(ENGINE_TILES[prefs.engine].name)} · ${st(SERVICE_LABELS[prefs.service])} · ${language}`;
}

/** Whether the workspace is on its way out; set again by every change of `settingsOpen`. */
const closing = linkedSignal(() => {
  settingsOpen();
  return false;
});

/** Closes the settings workspace after its exit (Electron's `settings-motion`, 140 ms), or at
 * once when the user asks for less motion. Use it in place of `settingsOpen.set(false)`. */
export function closeSettings(): void {
  if (!settingsOpen() || closing()) return;
  if (reduceMotion()) {
    settingsOpen.set(false);
    return;
  }
  closing.set(true);
  setTimeout(() => {
    if (closing()) settingsOpen.set(false);
  }, slow(PANEL_OUT_MS));
}

/** ⌘, and the gear: opens the workspace, or closes it after its exit. */
export function toggleSettings(): void {
  if (settingsOpen() && !closing()) closeSettings();
  else settingsOpen.set(true);
}

const close = closeSettings;

/** The settings workspace, over the window while `settingsOpen()`: the
 * categories on the left, the chosen one's sections on the right. Escape,
 * the close button, a press outside it and ⌘, close it. It comes in with
 * Electron's `settings-motion` (180 ms from 5 points up at 98.5 %) and goes
 * with it through `closeSettings`. */
export function SettingsPanel() {
  const motion = panelMotion(closing);
  const width = () => Math.min(1080, windowSize().width - 36);
  const top = () => toolbarHeight() + 12;
  const height = () => Math.max(240, Math.min(740, windowSize().height - top() - 22));
  const title = () => st(SECTIONS.find((section) => section.id === settingsSection())!.label);
  return (
    <Dialog
      open
      animation="none"
      onOpenChange={({ open }) => !open && close()}
      accessibilityLabel={st('title')}
      backdropStyle={{ backgroundColor: 'rgba(0,0,0,0.08)' }}
      style={{
        position: 'absolute',
        top: top(),
        left: (windowSize().width - width()) / 2,
        width: width(),
        height: height(),
        backgroundColor: 'transparent',
      }}
    >
      <View
        testID="settings-panel"
        class="flex-1 flex-row"
        style={{
          overflow: 'hidden',
          borderRadius: 26,
          borderCurve: 'continuous',
          backgroundColor: palette().card,
          boxShadow: '0 18px 70px rgba(0,0,0,0.2), 0 2px 9px rgba(0,0,0,0.13)',
          ...motion,
        }}
      >
        <View
          testID="settings-categories"
          role="navigation"
          accessibilityLabel={st('title')}
          style={{
            width: 190,
            paddingTop: 22,
            paddingHorizontal: 10,
            paddingBottom: 12,
            gap: 3,
            backgroundColor: palette().sidebar,
            borderRightWidth: 1,
            borderRightColor: palette().border,
          }}
        >
          {SECTIONS.map((section) => {
            const current = () => settingsSection() === section.id;
            return (
              <View
                role="tab"
                testID={`settings-category-${section.id}`}
                accessibilityLabel={st(section.label)}
                accessibilityState={{ selected: current() }}
                onPress={() => settingsSection.set(section.id)}
                class="flex-row items-center rounded-[10px]"
                style={{
                  minHeight: 32,
                  gap: 10,
                  paddingHorizontal: 9,
                  paddingVertical: 5,
                  backgroundColor: current() ? colors.accent : 'transparent',
                }}
              >
                <View
                  class="items-center justify-center"
                  style={{ width: 22, height: 22, borderRadius: 5, backgroundColor: section.tile }}
                >
                  <Image
                    src={section.icon}
                    style={{ width: 14, height: 14, tintColor: '#ffffff' }}
                  />
                </View>
                <Text
                  class="flex-1 truncate"
                  style={{
                    fontSize: 13,
                    fontWeight: current() ? '600' : '400',
                    color: current() ? '#ffffff' : colors.text,
                  }}
                >
                  {st(section.label)}
                </Text>
              </View>
            );
          })}
          <View class="flex-1" />
          <Text
            testID="settings-summary"
            role="status"
            style={{ fontSize: 11, lineHeight: 17, color: colors.secondary, paddingHorizontal: 10 }}
          >
            {summary()}
          </Text>
        </View>
        <View class="flex-1">
          <View
            class="flex-row items-center justify-between"
            style={{
              height: 64,
              paddingHorizontal: 22,
              borderBottomWidth: 1,
              borderBottomColor: palette().border,
            }}
          >
            <Text
              testID="settings-title"
              role="header"
              style={{ fontSize: 18, fontWeight: '700', color: colors.text }}
            >
              {title()}
            </Text>
            <View
              role="button"
              testID="settings-close"
              accessibilityLabel={st('close')}
              onPress={close}
              class="items-center justify-center rounded-[6px]"
              hoverStyle={{ backgroundColor: palette().hover }}
              style={{ width: 28, height: 28 }}
            >
              <Image
                src={symbols.xmark}
                style={{ width: 13, height: 13, tintColor: colors.secondary }}
              />
            </View>
          </View>
          <Scroll testID="settings-content" class="flex-1" contentStyle={{ padding: 28, gap: 18 }}>
            <If when={settingsSection() === 'general'}>
              <GeneralPage />
            </If>
            <If when={settingsSection() === 'appearance'}>
              <AppearancePage />
            </If>
            <If when={settingsSection() === 'translation'}>
              <TranslationPage />
            </If>
            <If when={settingsSection() === 'providers'}>
              <ProvidersPage />
            </If>
            <If when={settingsSection() === 'shortcuts'}>
              <ShortcutsPage />
            </If>
            <If when={settingsSection() === 'about'}>
              <AboutPage />
            </If>
          </Scroll>
        </View>
      </View>
    </Dialog>
  );
}
