import { createMotion, effect, Text, View } from 'nsh';
import { annotationsVisible, hasAnnotations } from '../annotations/state';
import { immersiveHeaderHidden } from '../navigation/immersive';
import { toggleViewMode, viewMode } from '../reader/mode';
import {
  currentDocument,
  currentPage,
  searchOpen,
  sidebarVisible,
  TAB_BAR_HEIGHT,
  tabBarVisible,
  toolbarHeight,
} from '../session';
import galleryIcon from '../tabs/icons/grid.svg';
import { tabText } from '../tabs/strings';
import { CompanionConnectionsButton } from '../companion/CompanionConnections';
import { KernelToolbarItems } from '../translation/KernelToolbarItems';
import { toggleSettings } from '../settings/SettingsPanel';
import { TabBar } from '../tabs/TabBar';
import { TranslationProgressRing, translationProgressLabel } from '../translation/ProgressRing';
import { translationPercent } from '../translation/scheduler';
import { showTranslations } from '../translation/state';
import { ChromeButton } from './ChromeButton';
import { MOTION_CURVE, MOTION_MS, slow, toggleSidebar } from './motion';
import { t } from './strings';
import { symbols } from './symbols';
import { liquidGlass } from '../settings/preferences';
import { chrome, colors, glass, solid } from './theme';

export function documentTitle(title: string): string {
  return title.toLowerCase().endsWith('.pdf') ? title : `${title}.pdf`;
}

/** How far the titlebar's blur reaches below the bar, as Electron's `inset: 0 0 -28px`. */
const BLUR_OVERHANG = 28;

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
          height: toolbarHeight() + BLUR_OVERHANG,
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

/** The titlebar with Liquid Glass off: Electron's solid `.toolbar` fill (`#fcfcfc` / `#28282b`)
 * with a hairline under it, so the pages no longer show through. */
function SolidTitlebar() {
  return (
    <View
      testID="titlebar-solid"
      class="absolute left-0 right-0 top-0"
      style={{
        height: toolbarHeight(),
        pointerEvents: 'none',
        backgroundColor: solid.chrome,
        borderBottomWidth: 1,
        borderColor: solid.innerEdge,
      }}
    />
  );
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
      label={
        (busy() && translationProgressLabel()) ||
        (showTranslations() ? t('showOriginal') : t('showTranslated'))
      }
      pressed={showTranslations()}
      color={showTranslations() ? colors.accent : colors.secondary}
      onPress={() => showTranslations.update((shown) => !shown)}
    >
      {busy() ? <TranslationProgressRing size={18} /> : undefined}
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
    <If when={!immersiveHeaderHidden()}>
      <ToolbarBar />
    </If>
  );
}

/** The toolbar's row, gone while the immersive header hides it. */
function ToolbarBar() {
  return (
    <View
      testID="toolbar"
      role="toolbar"
      desktop={{ windowDrag: true }}
      class="absolute left-0 right-0 top-0 flex-row items-center"
      style={{
        height: toolbarHeight(),
        paddingLeft: 88,
        paddingRight: 14,
        paddingBottom: tabBarVisible() ? TAB_BAR_HEIGHT : 0,
        gap: 18,
        backgroundColor: 'transparent',
      }}
    >
      <ProgressiveTitlebar />
      <View style={{ width: 38, height: 34 }}>
        <If when={currentDocument()}>
          <ChromeButton
            lens
            testID="sidebar-toggle"
            icon={symbols.sidebarLeft}
            label={sidebarVisible() ? t('hideThumbnails') : t('showThumbnails')}
            expanded={sidebarVisible()}
            onPress={toggleSidebar}
          />
        </If>
      </View>
      <View class="flex-1 justify-center" style={{ minWidth: 0, gap: 1 }}>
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
      <If when={currentDocument()}>
        <View class="flex-row items-center" style={{ gap: 8 }}>
          <ChromeButton
            lens
            testID="gallery-toggle"
            icon={galleryIcon}
            label={tabText('pageGallery')}
            pressed={viewMode() === 'gallery'}
            color={viewMode() === 'gallery' ? colors.accent : colors.secondary}
            onPress={toggleViewMode}
          />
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
          <KernelToolbarItems />
          <TranslationButton />
          <ChromeButton
            lens
            testID="search-toggle"
            icon={symbols.magnifyingglass}
            label={t('search')}
            pressed={searchOpen()}
            onPress={() => searchOpen.update((open) => !open)}
          />
          <CompanionConnectionsButton />
          <ChromeButton
            lens
            testID="settings-toggle"
            icon={symbols.gearshape}
            label={t('settings')}
            onPress={toggleSettings}
          />
        </View>
      </If>
      <If when={tabBarVisible()}>
        <TabBar />
      </If>
    </View>
  );
}
