import { createMotion, effect, keymap, Text, View } from 'nsh';
import { annotationsVisible, hasAnnotations } from '../annotations/state';
import { immersiveHeaderHidden } from '../navigation/immersive';
import {
  currentDocument,
  currentPage,
  pageAreaWidth,
  fullScreen,
  searchOpen,
  sidebarVisible,
  TAB_BAR_HEIGHT,
  tabBarVisible,
  toolbarHeight,
} from '../session';
import { CompanionConnectionsButton } from '../companion/CompanionConnections';
import { KernelToolbarItems } from '../translation/KernelToolbarItems';
import { toggleSettings } from '../settings/SettingsPanel';
import { key, type ShortcutId } from '../settings/shortcuts';
import { TabBar } from '../tabs/TabBar';
import { TranslationProgressRing, translationProgressLabel } from '../translation/ProgressRing';
import { translationPercent } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import { ChromeButton } from './ChromeButton';
import { MOTION_CURVE, MOTION_MS, slow, toggleSidebar } from './motion';
import { t } from './strings';
import { symbols } from './symbols';
import { liquidGlass, transparencyReduced } from '../settings/preferences';
import { chrome, colors, fills, glass, solid } from './theme';
import { TITLEBAR_OVERHANG } from './TitlebarWash';

/** A document's name as Electron shows it: its file name, `.pdf` added unless it already ends in
 * `.pdf` or, for a converted book, `.epub`. */
export function documentTitle(title: string): string {
  return /\.(pdf|epub)$/i.test(title) ? title : `${title}.pdf`;
}

/** Electron's seven blur levels (`progressive-titlebar.css`): each layer's radius, and where its
 * mask stays opaque and where it has faded out, in percent from the top. */
const BLUR_LEVELS = [
  { radius: 1, start: 80, end: 100 },
  { radius: 2, start: 66, end: 94 },
  { radius: 4, start: 52, end: 80 },
  { radius: 6, start: 38, end: 66 },
  { radius: 10, start: 24, end: 52 },
  { radius: 16, start: 10, end: 38 },
  { radius: 20, start: 0, end: 24 },
];

/** The Liquid Glass titlebar of the Electron app: no fill of its own, but seven backdrop blurs,
 * each masked off further down, over a tint that fades out, so the pages scrolling under the bar
 * blur most at the top and come back into focus 28 points below it. */
function ProgressiveTitlebar() {
  return (
    <If when={liquidGlass()} else={<SolidTitlebar />}>
      <View
        testID="titlebar-blur"
        class="absolute left-0 right-0 top-0"
        style={{
          height: toolbarHeight() + TITLEBAR_OVERHANG,
          pointerEvents: 'none',
          backgroundImage: glass.titlebarTint,
        }}
      >
        {BLUR_LEVELS.map((level) => (
          <View
            class="absolute inset-0"
            style={{
              pointerEvents: 'none',
              backdropFilter: `blur(${level.radius}px) saturate(125%)`,
              maskImage: `linear-gradient(to bottom, black 0%, black ${level.start}%, transparent ${level.end}%)`,
            }}
          />
        ))}
      </View>
    </If>
  );
}

/** The titlebar with Liquid Glass off: Electron's `.content-glass .toolbar`, a translucent fill
 * over a blur of the pages under it, with its `--chrome-divider` hairline along the bottom; under
 * Reduce transparency opaque (`#fcfcfc` / `#28282b`). */
function SolidTitlebar() {
  return (
    <View
      testID="titlebar-solid"
      class="absolute left-0 right-0 top-0"
      style={{
        height: toolbarHeight(),
        pointerEvents: 'none',
        backgroundColor: fills.toolbar,
        borderBottomWidth: 1,
        borderColor: transparencyReduced() ? solid.innerEdge : chrome.divider,
        ...(transparencyReduced() ? {} : { backdropFilter: 'blur(20px) saturate(125%)' }),
      }}
    />
  );
}

/** Electron's `toolbarHint`: the tooltip with the command's current shortcut after it, as
 * "Search original or translated text (⌘F)", or bare when the user removed the shortcut. */
export function toolbarHint(description: string, id: ShortcutId): string {
  const keystroke = key(id);
  return keystroke ? `${description} (${keymap.label(keystroke)})` : description;
}

/** Show Original / Translation, with Electron's progress ring, filled to the queue's share
 * done, in place of the book while pages translate. */
function TranslationButton() {
  const busy = () => translationPercent() !== null;
  return (
    <ChromeButton
      lens
      testID="translation-toggle"
      icon={symbols.bookClosed}
      label={t('translationToggle')}
      tooltip={
        (busy() && translationProgressLabel()) ||
        toolbarHint(showTranslations() ? t('showOriginal') : t('showTranslated'), 'showTranslation')
      }
      pressed={showTranslations()}
      color={showTranslations() ? colors.accent : colors.secondary}
      onPress={() => showTranslations.update((shown) => !shown)}
    >
      {busy() ? <TranslationProgressRing size={22} /> : undefined}
    </ChromeButton>
  );
}

/** The document's name, fading in over Electron's 160 ms motion when the tab shows another
 * document or the start page. */
function Title() {
  const title = () => (currentDocument() ? documentTitle(currentDocument()!.title) : t('appName'));
  const fade = createMotion();
  let shown: string | null = null;
  effect(() => {
    const next = title();
    if (shown !== null && shown !== next)
      void fade.play({
        duration: slow(MOTION_MS),
        keyframes: { opacity: [0, 1], translateY: [{ value: 3, easing: MOTION_CURVE }, 0] },
      });
    shown = next;
  });
  return (
    <Text
      testID="document-title"
      class="truncate"
      style={{
        fontSize: 13,
        fontWeight: '600',
        letterSpacing: -0.13,
        color: colors.text,
        ...fade.style,
      }}
    >
      {title()}
    </Text>
  );
}

/** The bar over the window's top edge: it moves the window and holds the reader's controls in its
 * top 64 points, and the tab bar under them while two or more tabs are open. It is drawn as
 * Electron's Liquid Glass titlebar: a progressive blur the pages scroll under, with each control a
 * glass lens of its own. */
export function Toolbar() {
  return (
    <If when={!immersiveHeaderHidden() && !fullScreen()}>
      <ToolbarBar />
    </If>
  );
}

/** The toolbar's row, gone while the immersive header hides it and in full screen (Electron's
 * `.is-fullscreen .toolbar`, with the tab bar in it). */
function ToolbarBar() {
  const compact = () => !currentDocument() && pageAreaWidth() > 0 && pageAreaWidth() <= 700;
  return (
    <View
      testID="toolbar"
      role="toolbar"
      desktop={{ windowDrag: true }}
      class="absolute left-0 right-0 top-0 flex-row items-center"
      style={{
        height: toolbarHeight(),
        paddingLeft: compact() ? 52 : 88,
        paddingRight: compact() ? 10 : 14,
        paddingBottom: tabBarVisible() ? TAB_BAR_HEIGHT : 0,
        gap: compact() ? 6 : 18,
        backgroundColor: 'transparent',
      }}
    >
      <ProgressiveTitlebar />
      <If when={currentDocument()}>
        <View style={{ width: 36, height: 34 }}>
          <ChromeButton
            lens
            testID="sidebar-toggle"
            icon={symbols.sidebarLeft}
            label={t('toggleSidebar')}
            tooltip={toolbarHint(
              sidebarVisible() ? t('hideThumbnails') : t('showThumbnails'),
              'toggleSidebar',
            )}
            expanded={sidebarVisible()}
            onPress={toggleSidebar}
          />
        </View>
      </If>
      <View class="flex-1 justify-center" style={{ minWidth: 0, gap: 1, overflow: 'hidden' }}>
        <Title />
        <If when={currentDocument()}>
          {(doc) => (
            <Text
              testID="page-indicator"
              class="truncate"
              style={{ fontSize: 11, color: colors.secondary }}
            >
              {t('pageOf', { current: currentPage() + 1, total: doc().pages.length })}
            </Text>
          )}
        </If>
      </View>
      <View class="flex-row items-center" style={{ gap: 8 }}>
        <If when={currentDocument()}>
          <If when={hasAnnotations()}>
            <ChromeButton
              lens
              testID="annotations-toggle"
              icon={annotationsVisible() ? symbols.eye : symbols.eyeSlash}
              label={annotationsVisible() ? t('hideAnnotations') : t('showAnnotations')}
              pressed={annotationsVisible()}
              onPress={() => annotationsVisible.update((shown) => !shown)}
            />
          </If>
        </If>
        <KernelToolbarItems />
        <If when={currentDocument()}>
          <TranslationButton />
          <ChromeButton
            lens
            testID="search-toggle"
            icon={symbols.magnifyingglass}
            label={t('search')}
            tooltip={toolbarHint(t('searchHint'), 'find')}
            pressed={searchOpen()}
            onPress={() => searchOpen.update((open) => !open)}
          />
        </If>
        <CompanionConnectionsButton />
        <ChromeButton
          lens
          testID="settings-toggle"
          icon={symbols.gearshape}
          label={t('settings')}
          tooltip={toolbarHint(t('settingsHint'), 'settings')}
          onPress={toggleSettings}
        />
      </View>
      <If when={tabBarVisible()}>
        <TabBar />
      </If>
    </View>
  );
}
