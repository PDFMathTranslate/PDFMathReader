import { Text, View } from 'nsh';
import { annotationsVisible, hasAnnotations } from '../annotations/state';
import { toggleViewMode, viewMode } from '../reader/mode';
import {
  currentDocument,
  currentPage,
  searchOpen,
  settingsOpen,
  sidebarVisible,
  TAB_BAR_HEIGHT,
  tabBarVisible,
  toolbarHeight,
} from '../session';
import galleryIcon from '../tabs/icons/grid.svg';
import { tabText } from '../tabs/strings';
import { TabBar } from '../tabs/TabBar';
import { showTranslations, translatingPages } from '../translation/state';
import { IconButton } from '../ui';
import { t } from './strings';
import { symbols } from './symbols';
import { colors, fills, SEPARATOR } from './theme';

export function documentTitle(title: string): string {
  return title.toLowerCase().endsWith('.pdf') ? title : `${title}.pdf`;
}

function ProgressRing() {
  return (
    <View
      testID="translation-progress"
      class="animate-spin rounded-full"
      style={{
        width: 18,
        height: 18,
        borderWidth: 2,
        borderColor: 'rgba(0,122,255,0.22)',
        borderTopColor: colors.accent,
      }}
    />
  );
}

function TranslationButton() {
  const busy = () => translatingPages() > 0;
  return (
    <IconButton
      testID="translation-toggle"
      icon={symbols.bookClosed}
      label={showTranslations() ? t('showOriginal') : t('showTranslated')}
      pressed={showTranslations()}
      color={showTranslations() ? colors.accent : colors.secondary}
      onPress={() => showTranslations.update((shown) => !shown)}
    >
      {busy() ? <ProgressRing /> : undefined}
    </IconButton>
  );
}

/** The bar over the window's top edge: it moves the window and holds the reader's controls in its
 * top 64 points, and the tab bar under them while two or more tabs are open. */
export function Toolbar() {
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
        borderBottomWidth: 1,
        borderBottomColor: SEPARATOR,
        backgroundColor: currentDocument() ? fills.toolbar : fills.pageArea,
        backdropFilter: currentDocument() ? 'blur(20px)' : 'none',
      }}
    >
      <View style={{ width: 36, height: 36 }}>
        <If when={currentDocument()}>
          <IconButton
            testID="sidebar-toggle"
            icon={symbols.sidebarLeft}
            label={sidebarVisible() ? t('hideThumbnails') : t('showThumbnails')}
            expanded={sidebarVisible()}
            onPress={() => sidebarVisible.update((shown) => !shown)}
          />
        </If>
      </View>
      <View class="flex-1 justify-center" style={{ minWidth: 0, gap: 1 }}>
        <Text
          testID="document-title"
          class="truncate"
          style={{ fontSize: 13, fontWeight: '600', letterSpacing: -0.13, color: colors.text }}
        >
          {currentDocument() ? documentTitle(currentDocument()!.title) : t('appName')}
        </Text>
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
        <View class="flex-row items-center" style={{ gap: 6 }}>
          <IconButton
            testID="gallery-toggle"
            icon={galleryIcon}
            iconSize={20}
            label={tabText('pageGallery')}
            pressed={viewMode() === 'gallery'}
            color={viewMode() === 'gallery' ? colors.accent : colors.secondary}
            onPress={toggleViewMode}
          />
          <If when={hasAnnotations()}>
            <IconButton
              testID="annotations-toggle"
              icon={annotationsVisible() ? symbols.eye : symbols.eyeSlash}
              iconSize={20}
              label={annotationsVisible() ? t('hideAnnotations') : t('showAnnotations')}
              pressed={annotationsVisible()}
              onPress={() => annotationsVisible.update((shown) => !shown)}
            />
          </If>
          <TranslationButton />
          <IconButton
            testID="search-toggle"
            icon={symbols.magnifyingglass}
            label={t('search')}
            pressed={searchOpen()}
            onPress={() => searchOpen.update((open) => !open)}
          />
          <IconButton
            testID="settings-toggle"
            icon={symbols.gearshape}
            label={t('settings')}
            onPress={() => settingsOpen.update((open) => !open)}
          />
        </View>
      </If>
      <If when={tabBarVisible()}>
        <TabBar />
      </If>
    </View>
  );
}
