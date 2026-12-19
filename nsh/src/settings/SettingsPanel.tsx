import {
  cleanup,
  colorScheme,
  Image,
  type JSX,
  keymap,
  linkedSignal,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
  windowSize,
} from 'nsh';
import { reducedMotion as reduceMotion } from '../shell/motion';
import { isAvailable, Window } from 'nsh/desktop';
import { Dialog, Input, Slider } from 'nsh/base';
import boltFill from '../../assets/symbols/bolt-fill@2x.png';
import cpuFill from '../../assets/symbols/cpu-fill@2x.png';
import flaskFill from '../../assets/symbols/flask-fill@2x.png';
import bookClosedFill from '../../assets/symbols/character-book-closed-fill@2x.png';
import circleLefthalf from '../../assets/symbols/circle-lefthalf-filled@2x.png';
import gauge from '../../assets/symbols/gauge-with-dots-needle-67percent@2x.png';
import gearshapeFill from '../../assets/symbols/gearshape-fill@2x.png';
import infoCircleFill from '../../assets/symbols/info-circle-fill@2x.png';
import kernelBalance from '../../assets/symbols/kernel-balance.svg';
import keyboard from '../../assets/symbols/keyboard@2x.png';
import network from '../../assets/symbols/network@2x.png';
import sparkles from '../../assets/symbols/sparkles@2x.png';
import { liveWindow, settingsOpen, toolbarHeight } from '../session';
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
  liquidGlass,
  MAX_PARALLEL,
  MIN_PARALLEL,
  type OpenAISettings,
  preferences,
  type Service,
  setOpenAI,
  setPreference,
  SUPPORTED_INTERACTION_MODES,
  SUPPORTED_TRANSLATION_MODES,
  TRANSLATION_MODES,
} from './preferences';
import { languageName } from './language-names';
import { Muted, palette, PopUp, Row, Section, sliderStyles, Tiles, Toggle } from './controls';
import { AboutPage } from './pages/AboutPage';
import { AdvancedPage } from './pages/AdvancedPage';
import { KernelInstallGuide, KernelStatusLine } from './pages/KernelGuide';
import { ExperimentalPage } from './pages/ExperimentalPage';
import { PerformancePage } from './pages/PerformancePage';
import { ShortcutsPage } from './pages/ShortcutsPage';
import { normalize, type SettingsSectionId, settingsIndex } from './search';
import { GlossarySection } from './sections/GlossarySection';
import { ProviderBrowser } from './sections/ProviderBrowser';
import { ProviderModelsSection } from './sections/ProviderModelsSection';
import { ReadingAidsSection } from './sections/ReadingAidsSection';
import { SkipReferencesRows } from './sections/TranslationScopeSection';
import { EpubSection } from './sections/EpubSection';
import { AppearanceStyleRows } from './sections/AppearanceStyleRows';
import { AutoAlignSection } from './sections/AutoAlignSection';
import { DocumentFontsSection } from './sections/DocumentFontsSection';
import { KernelShortcutSection } from './sections/KernelShortcutSection';
import {
  AutoHideHeaderRow,
  DocumentProcessingRows,
  RestoreDocumentsRow,
  SmoothScrollingRows,
} from './sections/NavigationSection';
import { ReducePaddingRow, WindowModeRows } from './sections/WindowBehaviorRows';
import { LiquidGlassRows } from './sections/LiquidGlassRows';
import { navText } from '../navigation/strings';
import { type SettingsKey, st } from './strings';
import { uiDirection, uiLanguageLabel } from '../i18n/languages';
import { slow } from '../shell/motion';
import { ALL_WRAP, createFocusGroup, VERTICAL_WRAP } from '../shell/focus-group';
import { engineAvailability } from '../translation/engines';
import { PANEL_OUT_MS, panelMotion } from '../ui-glass';

const SECTIONS = [
  { id: 'general', label: 'general', icon: gearshapeFill, tile: ['#a4a4a8', '#858589'] },
  { id: 'appearance', label: 'appearance', icon: circleLefthalf, tile: ['#303033', '#111113'] },
  {
    id: 'translation',
    label: 'translationBehavior',
    icon: bookClosedFill,
    tile: ['#00aaff', '#007aff'],
  },
  { id: 'providers', label: 'providers', icon: network, tile: ['#00aaff', '#007aff'] },
  { id: 'shortcuts', label: 'shortcuts', icon: keyboard, tile: ['#ff9500', '#e88100'] },
  { id: 'kernel', label: 'advancedCategory', icon: cpuFill, tile: ['#a4a4a8', '#858589'] },
  { id: 'performance', label: 'performance', icon: gauge, tile: ['#ff453a', '#e63229'] },
  {
    id: 'experimental',
    label: 'experimentalCategory',
    icon: flaskFill,
    tile: ['#34c759', '#28a745'],
  },
  { id: 'about', label: 'about', icon: infoCircleFill, tile: ['#8065ff', '#6549f5'] },
] as const satisfies readonly {
  id: SettingsSectionId;
  label: SettingsKey;
  icon: unknown;
  tile: readonly [string, string];
}[];
type SectionId = SettingsSectionId;

/** The category shown, kept while the app runs as Electron keeps it. */
export const settingsSection = signal<SectionId>('general');

const ENGINE_TILES = {
  pdf_inspector: { mode: 'speed', name: 'ultraFast', icon: boltFill },
  pdf_math_fast: { mode: 'balance', name: 'fast', icon: kernelBalance },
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

function ParallelSlider(props: {
  testID: string;
  label: string;
  value: number;
  divided?: boolean;
  onChange: (value: number) => void;
}) {
  const marks = [
    { level: 1, label: st('parallelOff') },
    { level: 2, label: '' },
    { level: 4, label: st('parallelMedium') },
    { level: 12, label: st('parallelMore') },
  ];
  const left = (level: number) =>
    `${((level - MIN_PARALLEL) / (MAX_PARALLEL - MIN_PARALLEL)) * 100}%` as `${number}%`;
  return (
    <View
      class="flex-row items-start"
      style={{
        paddingTop: props.divided ? 13 : 3,
        borderTopWidth: props.divided ? 1 : 0,
        borderTopColor: palette().divider,
      }}
    >
      <Text style={{ width: 166, fontSize: 13, lineHeight: 20, color: colors.text }}>
        {props.label}
      </Text>
      <View class="flex-1" style={{ marginRight: 10 }}>
        <Slider
          testID={props.testID}
          value={props.value}
          min={MIN_PARALLEL}
          max={MAX_PARALLEL}
          step={1}
          onChange={({ value }) => props.onChange(value as number)}
          accessibilityLabel={props.label}
          {...sliderStyles()}
        />
        <View style={{ height: 27 }}>
          {marks.map((mark) => (
            <View
              class="absolute items-center"
              style={{ left: left(mark.level), width: 80, marginLeft: -40, top: 4.5, gap: 5.5 }}
            >
              <View
                style={{
                  width: 3,
                  height: 3,
                  borderRadius: 1.5,
                  borderCurve: 'continuous',
                  backgroundColor: '#aaaaaa',
                }}
              />
              <Text style={{ fontSize: 11, lineHeight: 14, color: colors.secondary }}>
                {mark.label}
              </Text>
            </View>
          ))}
        </View>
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
  const engine = untracked(preferences).engine;
  const draft = signal(untracked(preferences).openai[props.field]);
  const save = () => {
    if (draft() !== preferences().kernelOpenAI[engine][props.field])
      setOpenAI(props.field, draft(), engine);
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
          borderCurve: 'continuous',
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

const modeArrows = createFocusGroup(ALL_WRAP);

function GeneralPage() {
  return (
    <>
      <Section title={st('kernelMode')}>
        <Tiles
          testID="setting-engine"
          arrows={modeArrows}
          label={st('mode')}
          value={preferences().engine}
          onChange={(value) => setPreference('engine', value as never)}
          options={ENGINES.map((engine) => ({
            value: engine,
            title: st(ENGINE_TILES[engine].mode),
            icon: ENGINE_TILES[engine].icon,
            disabled: engineAvailability().installing !== null,
          }))}
        />
        <KernelStatusLine />
        <KernelInstallGuide />
      </Section>
      <Section title={st('interaction')} rows>
        <Row label={st('documentOpenMode')} divided={false}>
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
        <Row label={st('interactionMode')} divided>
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
        <RestoreDocumentsRow />
        <AutoHideHeaderRow />
      </Section>
      <Section title={navText('readingBehavior')}>
        <WindowModeRows />
        <Row label={st('optimizeParagraphGaps')}>
          <Toggle
            testID="setting-optimize-paragraph-gaps"
            label={st('optimizeParagraphGaps')}
            checked={preferences().optimizeParagraphGaps}
            onChange={(checked) => setPreference('optimizeParagraphGaps', checked)}
          />
        </Row>
        <Muted>{st('optimizeParagraphGapsHint')}</Muted>
        <ReducePaddingRow />
        <Row label={st('coverOriginalText')}>
          <Toggle
            testID="setting-cover-original-text"
            label={st('coverOriginalText')}
            checked={preferences().coverOriginalText}
            onChange={(checked) => setPreference('coverOriginalText', checked)}
          />
        </Row>
        <Muted>{st('coverOriginalTextHint')}</Muted>
        <SmoothScrollingRows />
        <SkipReferencesRows />
      </Section>
      <ReadingAidsSection />
      <Section title={navText('documentProcessing')}>
        <AutoAlignSection />
        <DocumentProcessingRows />
        <EpubSection />
      </Section>
    </>
  );
}

function AppearancePage() {
  return (
    <>
      <Section title={st('style')}>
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
      <Section title={st('interface')} rows>
        <Row label={st('interfaceLanguage')} divided={false}>
          <PopUp
            testID="setting-interface-language"
            label={st('interfaceLanguage')}
            value={preferences().interfaceLanguage}
            onChange={(value) => setPreference('interfaceLanguage', value as never)}
            items={INTERFACE_LANGUAGES.map((language) => ({
              value: language,
              title: language === 'system' ? st('systemLanguage') : uiLanguageLabel(language),
            }))}
          />
        </Row>
        <LiquidGlassRows />
        <KernelShortcutSection />
      </Section>
      <DocumentFontsSection />
      <DocumentFontsSection cjk />
    </>
  );
}

function TranslationPage() {
  const languages = LANGUAGES.map((language) => ({
    value: language.name,
    title: languageName(language.name),
  }));
  return (
    <>
      <Section title={st('languageSection')} rows>
        <Row label={st('sourceLanguage')} divided={false}>
          <PopUp
            testID="setting-source-language"
            label={st('sourceLanguage')}
            value={preferences().sourceLanguage}
            onChange={(value) => setPreference('sourceLanguage', value)}
            items={languages}
            searchable
          />
        </Row>
        <Row label={st('translateInto')} divided>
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
            width={400}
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
          divided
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

/** The current kernel's OpenAI-compatible key, model, base URL and model list, built anew for
 * each kernel so a draft is saved to the kernel it was typed for. */
function OpenAIFields() {
  return (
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
  );
}

type Category = (typeof SECTIONS)[number];

/** A category of the settings sidebar: its colored tile, its name, selected while shown; with a
 * search result's setting name under it as `detail`. */
/** ↑ and ↓, Home and End through the categories, as Electron's `navKey`. */
const categoryArrows = createFocusGroup(VERTICAL_WRAP);

function CategoryButton(props: { section: Category; detail?: string; onPress?: () => void }) {
  const section = props.section;
  const current = () => !props.detail && settingsSection() === section.id;
  const index = SECTIONS.indexOf(section);
  const keyed = !props.detail;
  let node: ViewRef | undefined;
  if (keyed) cleanup(() => categoryArrows.release(index, node));
  return (
    <View
      role="tab"
      focusable
      ref={(view: ViewRef) => {
        node = view;
        if (keyed) categoryArrows.register(index, view);
      }}
      {...(keyed
        ? categoryArrows.focusHandlers(
            () => index,
            () => SECTIONS.length,
            (target) => settingsSection.set(SECTIONS[target].id),
          )
        : {})}
      testID={
        props.detail
          ? `settings-result-${section.id}-${props.detail}`
          : `settings-category-${section.id}`
      }
      accessibilityLabel={
        props.detail ? `${props.detail} · ${st(section.label)}` : st(section.label)
      }
      accessibilityState={{ selected: current() }}
      tooltip={props.detail ? `${st(section.label)} › ${props.detail}` : st(section.label)}
      onPress={() => {
        node?.focus();
        if (props.onPress) props.onPress();
        else settingsSection.set(section.id);
      }}
      class="flex-row items-center rounded-[6px] corner-squircle"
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
        style={{
          width: 22,
          height: 22,
          borderRadius: 5,
          borderCurve: 'continuous',
          backgroundImage: `linear-gradient(180deg, ${section.tile[0]}, ${section.tile[1]})`,
          boxShadow: '0 1px 2px rgba(0,0,0,0.19)',
        }}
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

/** Electron's sidebar search field (`label.sidebar-search`) above the categories: a 30-point
 * capsule, 18 points over the first category (15 here plus the column's 3-point gap). */
function SettingsSearchField() {
  return (
    <View
      class="flex-row items-center"
      style={{
        height: 30,
        borderRadius: 15,
        borderCurve: 'continuous',
        marginBottom: 15,
        paddingHorizontal: 10,
        gap: 7,
        backgroundColor: palette().control,
        borderWidth: 1,
        borderColor: palette().border,
      }}
    >
      <Image
        src={symbols.magnifyingglass}
        style={{ width: 14, height: 14, tintColor: colors.secondary }}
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
  const language = languageName(prefs.targetLanguage);
  return `${st(ENGINE_TILES[prefs.engine].name)} · ${st(SERVICE_LABELS[prefs.service])} · ${language}`;
}

/** Whether the workspace is on its way out; set again by every change of `settingsOpen`. */
const closing = linkedSignal(() => {
  settingsOpen();
  return false;
});

/** Closes the settings: the settings window at once, or the workspace over the window after its
 * exit (Electron's `settings-motion`, 140 ms), at once when the user asks for less motion. Use it
 * in place of `settingsOpen.set(false)`. */
export function closeSettings(): void {
  if (!settingsOpen() || closing()) return;
  settingsQuery.set('');
  if (isAvailable || reduceMotion()) {
    settingsOpen.set(false);
    return;
  }
  closing.set(true);
  setTimeout(() => {
    if (closing()) settingsOpen.set(false);
  }, slow(PANEL_OUT_MS));
}

/** ⌘, and the gear: opens the settings window, or brings it to the front when it is open, as
 * Electron's `openSettingsWindow`; off the desktops, opens the workspace or closes it. */
export function toggleSettings(): void {
  if (isAvailable && settingsOpen()) {
    Window.get(SETTINGS_WINDOW)?.focus();
    return;
  }
  if (settingsOpen() && !closing()) closeSettings();
  else settingsOpen.set(true);
}

/** Opens the settings on `section`, as Electron's Choose Language… does. */
export function openSettingsAt(section: SectionId): void {
  settingsSection.set(section);
  if (isAvailable || !settingsOpen() || closing()) toggleSettings();
}

/** Opens General with the current mode focused, as Electron's Choose Kernel… does. */
export function openKernelModes(): void {
  openSettingsAt('general');
  modeArrows.focus(ENGINES.indexOf(preferences().engine));
}

const close = closeSettings;

/** The settings window's id. */
const SETTINGS_WINDOW = 'settings';

/** The categories column of the settings window: 18.78 % of its width, from 132 to 180 points,
 * as Electron's `.native-settings-window` grid. */
function windowCategoriesWidth(width: number): number {
  return Math.max(132, Math.min(180, width * 0.1878));
}

/** The categories on the left and the chosen one's page on the right. In the settings window
 * (`windowed`) it fills the window as Electron's `.native-settings-window`: the categories clear
 * the traffic lights over the window's material, the search is in them, the heading has no close
 * button (and Providers none at all), and both move the window. Over the window it is Electron's floating workspace. */
function SettingsWorkspace(props: { windowed: boolean }) {
  const width = signal(0);
  const title = () => st(SECTIONS.find((section) => section.id === settingsSection())!.label);
  /** Electron's settings window shows Providers without a heading, as a list and its details. */
  const providersInWindow = () => props.windowed && settingsSection() === 'providers';
  return (
    <View
      class="flex-1 flex-row"
      onLayout={(event) => width.set(event.bounds.size.width)}
      style={{ overflow: 'hidden' }}
    >
      <View
        testID="settings-categories"
        role="navigation"
        accessibilityLabel={st('title')}
        desktop={{ windowDrag: props.windowed }}
        style={
          props.windowed
            ? {
                width: windowCategoriesWidth(width()),
                paddingTop: 60,
                paddingHorizontal: 12,
                paddingBottom: 14,
                gap: 3,
                backgroundColor: palette().card,
                borderRightWidth: 1,
                borderRightColor: palette().border,
              }
            : {
                width: 220,
                paddingTop: 22,
                paddingHorizontal: 10,
                paddingBottom: 12,
                gap: 3,
                backgroundColor: palette().sidebar,
                borderRightWidth: 1,
                borderRightColor: palette().border,
              }
        }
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
          class="truncate"
          tooltip={summary()}
          style={{ fontSize: 11, lineHeight: 17, color: colors.secondary, paddingHorizontal: 10 }}
        >
          {summary()}
        </Text>
      </View>
      <View class="flex-1" style={{ backgroundColor: palette().card }}>
        <If when={!providersInWindow()}>
          <View
            class="flex-row items-center justify-between"
            desktop={{ windowDrag: props.windowed }}
            style={{
              height: 64,
              paddingHorizontal: props.windowed ? 28 : 22,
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
            <If when={!props.windowed}>
              <View
                role="button"
                testID="settings-close"
                accessibilityLabel={st('close')}
                onPress={close}
                class="items-center justify-center rounded-[6px] corner-squircle"
                hoverStyle={{ backgroundColor: palette().hover }}
                style={{ width: 28, height: 28 }}
              >
                <Image
                  src={symbols.xmark}
                  style={{ width: 13, height: 13, tintColor: colors.secondary }}
                />
              </View>
            </If>
          </View>
        </If>
        <If
          when={settingsSection() !== 'providers'}
          else={
            <ProviderBrowser
              label={(service) => st(SERVICE_LABELS[service])}
              openAI={() => (
                <Each of={[preferences().engine]} key={(engine) => engine}>
                  {() => <OpenAIFields />}
                </Each>
              )}
            />
          }
        >
          <Scroll
            testID="settings-content"
            class="flex-1"
            contentStyle={
              props.windowed
                ? {
                    paddingTop: 28,
                    paddingHorizontal: 24,
                    paddingBottom: 28,
                    gap: 22,
                  }
                : { padding: 28, gap: 18 }
            }
          >
            <If when={settingsSection() === 'general'}>
              <GeneralPage />
            </If>
            <If when={settingsSection() === 'appearance'}>
              <AppearancePage />
            </If>
            <If when={settingsSection() === 'translation'}>
              <TranslationPage />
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
        </If>
      </View>
    </View>
  );
}

/** The settings as Electron opens them on the desktop (`openSettingsWindow`): a window of their
 * own, 920 × 780 and at least 680 × 500, centered, owned by the window they opened from, with the
 * document windows' hidden title bar, inset traffic lights and sidebar material. Escape, the close
 * button and ⌘, close it; ⌘, brings it to the front while it is open. Mount it in the app root. */
export function SettingsWindow() {
  if (!isAvailable) return null;
  return (
    <Window
      id={SETTINGS_WINDOW}
      title="PDFMathReader Settings"
      parent={untracked(liveWindow)}
      defaultSize={{ width: 920, height: 780 }}
      minSize={{ width: 680, height: 500 }}
      defaultPosition="center"
      backdrop="sidebar"
      titleBar={{ style: 'hidden', height: 64, controlsOffset: { x: 18, y: 24 } }}
      closeOnEscape
      open={settingsOpen()}
      onOpenChange={({ open }) => {
        if (open) return;
        settingsQuery.set('');
        settingsOpen.set(false);
      }}
    >
      {() => (
        <View testID="settings-panel" class="flex-1" style={{ direction: uiDirection() }}>
          <SettingsWorkspace windowed />
        </View>
      )}
    </Window>
  );
}

/** The settings workspace over the window while `settingsOpen()`, where there are no windows of
 * their own (off the desktops): the categories on the left, the chosen one's sections on the
 * right. Escape, the close button, a press outside it and ⌘, close it. It comes in with
 * Electron's `settings-motion` (180 ms from 5 points up at 98.5 %) and goes with it through
 * `closeSettings`. */
export function SettingsPanel() {
  if (isAvailable) return null;
  const motion = panelMotion(closing);
  const width = () => Math.min(1080, windowSize().width - 36);
  const top = () => toolbarHeight() + 12;
  const height = () => Math.max(240, Math.min(740, windowSize().height - top() - 22));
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
        class="flex-1"
        style={{
          overflow: 'hidden',
          borderRadius: 26,
          borderCurve: 'continuous',
          backgroundColor: palette().card,
          boxShadow: '0 18px 70px rgba(0,0,0,0.2), 0 2px 9px rgba(0,0,0,0.13)',
          ...motion,
        }}
      >
        <SettingsWorkspace windowed={false} />
      </View>
    </Dialog>
  );
}
