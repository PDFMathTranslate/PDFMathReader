import { Image, pixelRatio, reduceMotion, resource, Scroll, signal, Text, View } from 'nsh';
import { Menu } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { forget, library, type LibraryEntry } from './library';
import { newTab, openFromLibrary, openFromPicker, toolbarHeight } from './session';
import { general, setGeneral } from './settings/general-actions';
import { menuText } from './shell/menu-strings';
import { changeTabs } from './shell/motion';
import {
  continueReadingIn,
  pdfApplications,
  refreshPdfApplications,
  revealDocument,
} from './shell/open-with';
import { t } from './shell/strings';
import { symbols } from './shell/symbols';
import { documentTitle } from './shell/Toolbar';
import { chrome, colors, fills } from './shell/theme';
import { openTranslationStatus } from './translation/commands';
import { tr } from './translation/strings';
import { Icon, IconButton } from './ui';

/** A cover's width and the space between covers in the Recents gallery, in points. */
const COVER_WIDTH = 96;
const COVER_HEIGHT = 128;
const COVER_GAP = 18;
const GALLERY_PADDING = 24;

/** Electron's `recent-magic-zoom.mjs`: Dock-style magnification of the covers. */
const MAX_SCALE = 2.4;
const SPREAD = 0.7;
const REACH = 2;

/** Each cover's scale and horizontal shift for a pointer at `pointerX` (in the row's
 * coordinates), as Electron's `magicZoomLayout`: a Gaussian bump lowered by its tail so it meets 1
 * without a step, neighbours pushed aside, and the point under the pointer kept in place. */
export function magicZoomLayout(
  centers: number[],
  width: number,
  pointerX: number,
): { scale: number; shift: number }[] {
  if (!centers.length) return [];
  const pitch =
    centers.length > 1
      ? (centers[centers.length - 1] - centers[0]) / (centers.length - 1)
      : width + COVER_GAP;
  const sigma = SPREAD * pitch;
  const cutoff = REACH / SPREAD;
  const tail = Math.exp(-(cutoff * cutoff) / 2);
  const scales = centers.map((center) => {
    const u = Math.abs(pointerX - center) / sigma;
    if (u >= cutoff) return 1;
    return 1 + ((MAX_SCALE - 1) * (Math.exp(-(u * u) / 2) - tail)) / (1 - tail);
  });
  let grown = 0;
  const fromLeft = scales.map((scale) => {
    const extra = (scale - 1) * width;
    const shift = grown + extra / 2;
    grown += extra;
    return shift;
  });
  let anchor = fromLeft[0];
  if (pointerX >= centers[centers.length - 1]) anchor = fromLeft[fromLeft.length - 1];
  else if (pointerX > centers[0]) {
    let index = 0;
    while (centers[index + 1] < pointerX) index += 1;
    const ratio = (pointerX - centers[index]) / (centers[index + 1] - centers[index] || 1);
    anchor = fromLeft[index] + (fromLeft[index + 1] - fromLeft[index]) * ratio;
  }
  return scales.map((scale, index) => ({ scale, shift: fromLeft[index] - anchor }));
}

/** A recent document's secondary-click menu: open it here or in a new tab, continue reading in
 * another app, show it in Finder, remove it from the recents. */
function openEntryMenu(entry: LibraryEntry, at: { x: number; y: number }) {
  void refreshPdfApplications(entry.id);
  const known = pdfApplications();
  const apps = known?.id === entry.id ? known.apps : [];
  void Menu.popup(
    [
      {
        label: t('openDocument', { name: documentTitle(entry.title) }),
        onSelect: () => void openFromLibrary(entry.id),
      },
      {
        label: t('openInNewTab'),
        onSelect: () =>
          changeTabs(() => {
            newTab();
            void openFromLibrary(entry.id);
          }),
      },
      { type: 'separator' },
      {
        label: menuText('continueReading'),
        submenu: [
          { label: menuText('defaultApp'), onSelect: () => continueReadingIn(entry.id, null) },
          { type: 'separator' },
          ...(apps.length
            ? apps.map((app) => ({
                label: app.name,
                onSelect: () => continueReadingIn(entry.id, app),
              }))
            : [{ label: menuText('noPdfApps'), disabled: true }]),
        ],
      },
      { label: menuText('viewInFinder'), onSelect: () => revealDocument(entry.id) },
      {
        label: tr('statusMenu'),
        onSelect: () => openTranslationStatus(entry.id, entry.title),
      },
      { type: 'separator' },
      { label: t('removeFromRecents'), onSelect: () => void forget(entry.id) },
    ],
    at,
  );
}

/** A document's first page, drawn for the gallery; the document icon while it renders or when
 * the document is gone. */
function Cover(props: { entry: LibraryEntry }) {
  const image = resource(
    () => ({ id: props.entry.id, pixels: Math.ceil(COVER_WIDTH * MAX_SCALE * pixelRatio()) }),
    (request) => Pdf.renderPage(request.id, 0, request.pixels).catch(() => null),
  );
  return (
    <View
      class="items-center justify-center overflow-hidden"
      style={{
        width: COVER_WIDTH,
        height: COVER_HEIGHT,
        borderRadius: 4,
        backgroundColor: '#ffffff',
        boxShadow: '0 1px 3px rgba(0,0,0,0.18), 0 4px 14px rgba(0,0,0,0.08)',
      }}
    >
      <If when={image()} else={<Icon src={symbols.docText} size={32} color={colors.tertiary} />}>
        {(src) => (
          <Image
            src={src()}
            style={{ width: COVER_WIDTH, height: COVER_HEIGHT, objectFit: 'contain' }}
          />
        )}
      </If>
    </View>
  );
}

/** Electron's Recents gallery: covers in a row, magnified under the pointer like the Dock while
 * Settings › Experimental › Magic zoom is on (and the system does not reduce motion). */
function Gallery() {
  const pointer = signal<number | null>(null);
  const zooming = () => general().recentMagicZoomEnabled && !reduceMotion();
  const layout = () => {
    const x = pointer();
    if (x === null || !zooming()) return null;
    const centers = library().map(
      (_, index) => GALLERY_PADDING + index * (COVER_WIDTH + COVER_GAP) + COVER_WIDTH / 2,
    );
    return magicZoomLayout(centers, COVER_WIDTH, x);
  };
  const lift = (COVER_HEIGHT * (MAX_SCALE - 1)) / 1.6;
  return (
    <Scroll testID="recent-gallery" horizontal class="w-full" contentStyle={{ flexGrow: 1 }}>
      <View
        class="flex-row items-end"
        onMouseMove={(event) => pointer.set(event.position.x)}
        onMouseLeave={() => pointer.set(null)}
        style={{
          gap: COVER_GAP,
          paddingHorizontal: GALLERY_PADDING,
          paddingTop: zooming() ? lift : 12,
          paddingBottom: 8,
          marginHorizontal: 'auto',
        }}
      >
        {library().map((entry, index) => {
          const zoom = () => layout()?.[index] ?? { scale: 1, shift: 0 };
          return (
            <View
              role="button"
              testID={`recent-${entry.id}`}
              accessibilityLabel={t('openDocument', { name: entry.title })}
              onPress={() => void openFromLibrary(entry.id)}
              onContextMenu={(event) => openEntryMenu(entry, event.pagePosition)}
              class="items-center"
              style={{
                width: COVER_WIDTH,
                gap: 6,
                zIndex: Math.round(zoom().scale * 10),
                transformOrigin: 'bottom',
                transform: [{ translateX: zoom().shift }, { scale: zoom().scale }],
                transitionProperty: 'transform',
                transitionDuration: pointer() === null ? 180 : 60,
                transitionTimingFunction: 'ease-out',
              }}
            >
              <Cover entry={entry} />
              <Text
                class="truncate"
                style={{
                  width: COVER_WIDTH,
                  fontSize: 11,
                  textAlign: 'center',
                  color: colors.text,
                }}
              >
                {documentTitle(entry.title)}
              </Text>
            </View>
          );
        })}
      </View>
    </Scroll>
  );
}

/** The recents as a list: title, page count and Remove, as the start page had them. */
function RecentList() {
  return (
    <View testID="recent-list" class="w-full max-w-[560px]" style={{ gap: 4 }}>
      <Each of={library()} key={(entry) => entry.id}>
        {(entry) => (
          <View
            class="flex-row items-center rounded-[8px]"
            hoverStyle={{ backgroundColor: chrome.hover }}
            onContextMenu={(event) => openEntryMenu(entry(), event.pagePosition)}
            style={{ paddingHorizontal: 10, paddingVertical: 6, gap: 10 }}
          >
            <Icon src={symbols.docText} size={18} color={colors.tertiary} />
            <View
              role="button"
              accessibilityLabel={t('openDocument', { name: entry().title })}
              onPress={() => void openFromLibrary(entry().id)}
              class="flex-1"
              style={{ gap: 1 }}
            >
              <Text class="truncate" style={{ fontSize: 13, color: colors.text }}>
                {documentTitle(entry().title)}
              </Text>
              <Text style={{ fontSize: 11, color: colors.secondary }}>
                {t('pageCount', { count: entry().pageCount })}
              </Text>
            </View>
            <IconButton
              icon={symbols.xmark}
              label={t('removeDocument', { name: entry().title })}
              size={28}
              iconSize={12}
              color={colors.tertiary}
              onPress={() => void forget(entry().id)}
            />
          </View>
        )}
      </Each>
    </View>
  );
}

/** Gallery / List, as Electron's recents header switches them. */
function ViewSwitch() {
  const option = (value: 'grid' | 'list', label: string) => (
    <View
      role="radio"
      testID={`recent-view-${value}`}
      accessibilityLabel={label}
      accessibilityState={{ checked: general().recentsView === value }}
      onPress={() => setGeneral('recentsView', value)}
      class="items-center justify-center rounded-[6px] px-2"
      style={{
        height: 22,
        backgroundColor: general().recentsView === value ? chrome.hover : 'transparent',
      }}
    >
      <Text style={{ fontSize: 11, color: colors.secondary }}>{label}</Text>
    </View>
  );
  return (
    <View
      role="radiogroup"
      accessibilityLabel={t('recentView')}
      class="flex-row"
      style={{ gap: 2 }}
    >
      {option('grid', t('recentGallery'))}
      {option('list', t('recentList'))}
    </View>
  );
}

/** The start page: Open PDF… and the recent documents, as a gallery of covers or a list. */
export function LibraryView() {
  return (
    <View
      testID="library"
      class="flex-1 items-center justify-center"
      style={{
        backgroundColor: fills.pageArea,
        paddingTop: toolbarHeight() + 24,
        paddingBottom: 38,
        paddingHorizontal: 24,
        gap: 18,
      }}
    >
      <Icon src={symbols.docText} size={56} color={colors.tertiary} />
      <View
        role="button"
        onPress={() => void openFromPicker()}
        class="flex-row items-center rounded-[8px] bg-[#007aff] active:bg-[#006ae0]"
        style={{ height: 32, paddingHorizontal: 16, gap: 6 }}
      >
        <Icon src={symbols.docBadgePlus} size={16} color="#ffffff" />
        <Text style={{ fontSize: 13, fontWeight: '500', color: '#ffffff' }}>{t('openPdf')}</Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>
        {t('description')}
      </Text>
      <If when={library().length > 0}>
        <View testID="recent" class="w-full items-center" style={{ gap: 8, marginTop: 12 }}>
          <View class="w-full max-w-[560px] flex-row items-center justify-between">
            <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text }}>
              {t('recent')}
            </Text>
            <ViewSwitch />
          </View>
          <If when={general().recentsView === 'grid'} else={<RecentList />}>
            <Gallery />
          </If>
        </View>
      </If>
    </View>
  );
}
