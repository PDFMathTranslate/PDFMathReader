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
import { Dialog, Input, Slider } from 'nsh/base';
import boltFill from '../../assets/symbols/bolt-fill@2x.png';
import cpuFill from '../../assets/symbols/cpu-fill@2x.png';
import flaskFill from '../../assets/symbols/flask-fill@2x.png';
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
import { Muted, palette, PopUp, Row, Section, Tiles, Toggle } from './controls';
import { AboutPage } from './pages/AboutPage';
import { AdvancedPage, KernelError, kernelStatus } from './pages/AdvancedPage';
import { ExperimentalPage } from './pages/ExperimentalPage';
import { PerformancePage } from './pages/PerformancePage';
import { ShortcutsPage } from './pages/ShortcutsPage';
import { normalize, type SettingsSectionId, settingsIndex } from './search';
import { GlossarySection } from './sections/GlossarySection';
import { CustomServicesSection } from './sections/CustomServicesSection';
import { ProviderModelsSection } from './sections/ProviderModelsSection';
import { ReadingAidsSection } from './sections/ReadingAidsSection';
import { TranslationScopeSection } from './sections/TranslationScopeSection';
import { AppearanceStyleRows } from './sections/AppearanceStyleRows';
import { AutoAlignSection } from './sections/AutoAlignSection';
import { DocumentFontsSection } from './sections/DocumentFontsSection';
import { KernelShortcutSection } from './sections/KernelShortcutSection';
import { DocumentProcessingRows, ReadingBehaviorRows } from './sections/NavigationSection';
import { PaddingAndBoundaryRows, WindowModeRows } from './sections/WindowBehaviorRows';
import { navText } from '../navigation/strings';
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
  { id: 'kernel', label: 'advancedCategory', icon: cpuFill, tile: '#5e5ce6' },
  { id: 'performance', label: 'performance', icon: gauge, tile: '#ff9500' },
  { id: 'experimental', label: 'experimentalCategory', icon: flaskFill, tile: '#34c759' },
  { id: 'about', label: 'about', icon: infoCircleFill, tile: '#7257fa' },
] as const satisfies readonly {
  id: SettingsSectionId;
  label: SettingsKey;
  icon: unknown;
  tile: string;
}[];
type SectionId = SettingsSectionId;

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
        <KernelError />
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
      <Section title={navText('readingBehavior')}>
        <WindowModeRows />
        <ReadingBehaviorRows />
        <Row label={st('optimizeParagraphGaps')}>
          <Toggle
            testID="setting-optimize-paragraph-gaps"
            label={st('optimizeParagraphGaps')}
            checked={preferences().optimizeParagraphGaps}
            onChange={(checked) => setPreference('optimizeParagraphGaps', checked)}
          />
        </Row>
        <Muted>{st('optimizeParagraphGapsHint')}</Muted>
        <PaddingAndBoundaryRows />
      </Section>
      <Section title={navText('documentProcessing')}>
        <DocumentProcessingRows />
        <AutoAlignSection />
      </Section>
      <ReadingAidsSection />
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
        <AppearanceStyleRows />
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
        <KernelShortcutSection />
      </Section>
      <DocumentFontsSection />
      <DocumentFontsSection cjk />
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
          {preferences().translationMode === 'full'
            ? st('fullDescription')
            : preferences().translationMode === 'reading'
              ? st('readingDescription')
              : st('readingAheadDescription')}
        </Muted>
        <TranslationScopeSection />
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
      <Section title={st('glossary')}>
        <GlossarySection />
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
          <ProviderModelsSection />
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
      <View style={{ height: 1, marginVertical: 8, backgroundColor: palette().border }} />
      <CustomServicesSection />
    </Section>
  );
}

type Category = (typeof SECTIONS)[number];

/** A category of the settings sidebar: its colored tile, its name, selected while shown; with a
 * search result's setting name under it as `detail`. */
function CategoryButton(props: { section: Category; detail?: string; onPress?: () => void }) {
  const section = props.section;
  const current = () => !props.detail && settingsSection() === section.id;
  return (
    <View
      role="tab"
      testID={
        props.detail
          ? `settings-result-${section.id}-${props.detail}`
          : `settings-category-${section.id}`
      }
      accessibilityLabel={
        props.detail ? `${props.detail} · ${st(section.label)}` : st(section.label)
      }
      accessibilityState={{ selected: current() }}
      onPress={props.onPress ?? (() => settingsSection.set(section.id))}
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
        <Image src={section.icon} style={{ width: 14, height: 14, tintColor: '#ffffff' }} />
      </View>
      <View class="flex-1">
        <Text
          class="truncate"
          style={{
            fontSize: 13,
            fontWeight: current() ? '600' : '400',
            color: current() ? '#ffffff' : colors.text,
          }}
        >
          {props.detail ?? st(section.label)}
        </Text>
        <If when={props.detail}>
          <Text class="truncate" style={{ fontSize: 11, color: colors.secondary }}>
            {st(section.label)}
          </Text>
        </If>
      </View>
    </View>
  );
}

/** What the settings search field holds; cleared when the workspace closes. */
const settingsQuery = signal('');

/** Electron's sidebar search field (`AppSearchField`) above the categories. */
function SettingsSearchField() {
  return (
    <View
      class="flex-row items-center rounded-[8px]"
      style={{
        height: 28,
        marginBottom: 8,
        paddingHorizontal: 8,
        gap: 6,
        backgroundColor: palette().control,
        borderWidth: 1,
        borderColor: palette().border,
      }}
    >
      <Image
        src={symbols.magnifyingglass}
        style={{ width: 12, height: 12, tintColor: colors.secondary }}
      />
      <Input
        testID="settings-search"
        class="flex-1"
        value={settingsQuery()}
        onChange={({ value }) => settingsQuery.set(value)}
        placeholder={st('searchSettings')}
        accessibilityLabel={st('searchSettings')}
        style={{ fontSize: 13, color: colors.text, backgroundColor: 'transparent' }}
      />
    </View>
  );
}

/** The search's matches, as Electron's `visibleSections`: each category whose name matches, then
 * the settings in it whose captions match, each opening its category. */
function SearchResults() {
  const results = () => {
    const query = normalize(settingsQuery());
    const index = settingsIndex();
    return SECTIONS.flatMap((section) => [
      ...(normalize(st(section.label)).includes(query) ? [{ section, detail: undefined }] : []),
      ...[
        ...new Set(
          index
            .filter(
              (entry) => entry.section === section.id && normalize(entry.label).includes(query),
            )
            .map((entry) => entry.label),
        ),
      ].map((label) => ({ section, detail: label })),
    ]);
  };
  return (
    <If
      when={results().length}
      else={
        <Text
          testID="settings-search-empty"
          style={{ padding: 10, fontSize: 12, color: colors.secondary }}
        >
          {st('searchNoResults')}
        </Text>
      }
    >
      <Scroll class="flex-1" contentStyle={{ gap: 3 }}>
        {results().map((result) => (
          <CategoryButton
            section={result.section}
            detail={result.detail}
            onPress={() => {
              settingsSection.set(result.section.id);
              settingsQuery.set('');
            }}
          />
        ))}
      </Scroll>
    </If>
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
  settingsQuery.set('');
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
            width: 220,
            paddingTop: 22,
            paddingHorizontal: 10,
            paddingBottom: 12,
            gap: 3,
            backgroundColor: palette().sidebar,
            borderRightWidth: 1,
            borderRightColor: palette().border,
          }}
        >
          <SettingsSearchField />
          <If
            when={normalize(settingsQuery())}
            else={SECTIONS.map((section) => (
              <CategoryButton section={section} />
            ))}
          >
            <SearchResults />
          </If>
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
            <If when={settingsSection() === 'kernel'}>
              <AdvancedPage />
            </If>
            <If when={settingsSection() === 'performance'}>
              <PerformancePage />
            </If>
            <If when={settingsSection() === 'experimental'}>
              <ExperimentalPage />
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
