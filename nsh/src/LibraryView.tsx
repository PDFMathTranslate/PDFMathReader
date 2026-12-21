import { Clipboard, Image, pixelRatio, resource, Scroll, signal, Text, View } from 'nsh';
import { reducedMotion as reduceMotion } from './shell/motion';
import { Menu, type MenuItem } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { foreground } from './activity/activity';
import {
  clearLibrary,
  forget,
  library,
  type LibraryEntry,
  setPinned,
  sourcePathOf,
} from './library';
import {
  notice,
  openFromLibrary,
  openFromPicker,
  opening,
  openSample,
  pageAreaHeight,
  pageAreaWidth,
  toolbarHeight,
} from './session';
import { general, setGeneral } from './settings/general-actions';
import { menuText } from './shell/menu-strings';
import { revealDocument } from './shell/open-with';
import { openInNewWindow } from './shell/windows';
import { backendDocument } from './translation/scheduler';
import { clearDocumentCache, errorMessage } from './backend';
import { t } from './shell/strings';
import { symbols } from './shell/symbols';
import { documentTitle } from './shell/Toolbar';
import { chrome, colors, fills, glass, solid } from './shell/theme';
import { TitlebarWash } from './shell/TitlebarWash';
import { liquidGlass } from './settings/preferences';
import recentGrid from '../assets/symbols/recent-grid.svg';
import recentList from '../assets/symbols/recent-list.svg';
import { openTranslationStatus } from './translation/commands';
import { Icon, IconButton } from './ui';
import { showToast } from './shell/Toast';

/** Electron's Recents gallery (`.recent-document`): a first page 182 points tall (132 wide for a
 * placeholder) on a card with an 8-point inset, a 1-point edge and 10-point corners, 18 points
 * apart, the row inset 4 points with 14 below. */
const COVER_WIDTH = 132;
const COVER_HEIGHT = 182;
const CARD_PADDING = 8;
const CARD_WIDTH = COVER_WIDTH + 2 * CARD_PADDING + 2;

/** A cover's width: the first page at 182 points tall (Electron's `img { height: 182px; width:
 * auto }`), or the placeholder's 132 for an entry saved before its page shape was known. */
function coverWidth(entry: LibraryEntry): number {
  return entry.aspect ? Math.round(COVER_HEIGHT * entry.aspect) : COVER_WIDTH;
}

function cardWidth(entry: LibraryEntry): number {
  return coverWidth(entry) + 2 * CARD_PADDING + 2;
}

/** The gallery row's own width: the cards, the gaps between them and the row's inset. The recents
 * block is as wide as this or its heading, whichever is wider (Electron's `.recent-documents {
 * width: max-content }`), with the covers from its left edge. */
function galleryWidth(): number {
  const cards = library().reduce((sum, entry) => sum + cardWidth(entry), 0);
  return cards + Math.max(0, library().length - 1) * COVER_GAP + 2 * GALLERY_PADDING;
}
const COVER_GAP = 18;
const GALLERY_PADDING = 4;
/** Electron's list view: rows 68 points tall, 6 apart, at most 780 points wide, each with a
 * 36 × 50 first page. */
const LIST_MAX_WIDTH = 780;
const LIST_ROW_HEIGHT = 68;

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

/** A recent document's secondary-click menu, Electron's `recents:contextMenu`: Open, Open in
 * New Window, Pin or Unpin, Remove from Recents; Copy File Location and Reveal in Finder; View
 * Translation Status; Clear Translation Cache. */
export function libraryEntryMenu(entry: LibraryEntry): MenuItem[] {
  const location = () => sourcePathOf(entry.id) ?? Pdf.documentPath(entry.id);
  return [
    { label: menuText('recentOpen'), onSelect: () => void openFromLibrary(entry.id) },
    { label: menuText('recentOpenWindow'), onSelect: () => openInNewWindow(entry.id) },
    {
      label: menuText(entry.pinned ? 'recentUnpin' : 'recentPin'),
      onSelect: () => void setPinned(entry.id, !entry.pinned),
    },
    { label: menuText('recentRemove'), onSelect: () => void forget(entry.id) },
    { type: 'separator' },
    {
      label: menuText('recentCopyLocation'),
      onSelect: () => void Clipboard.writeText(location()).catch(() => undefined),
    },
    { label: menuText('recentReveal'), onSelect: () => revealDocument(entry.id) },
    { type: 'separator' },
    {
      label: menuText('recentStatus'),
      onSelect: () => openTranslationStatus(entry.id, entry.title),
    },
    { type: 'separator' },
    { label: menuText('recentClearCache'), onSelect: () => void clearTranslationCache(entry.id) },
  ];
}

function openEntryMenu(entry: LibraryEntry, at: { x: number; y: number }) {
  void Menu.popup(libraryEntryMenu(entry), at);
}

/** Clear Translation Cache: the backend's cached translations of document `id`. */
async function clearTranslationCache(id: string): Promise<void> {
  try {
    await clearDocumentCache(await backendDocument(id));
    showToast(menuText('cacheCleared'));
  } catch (error) {
    notice.set(errorMessage(error));
  }
}

/** A document's first page, drawn for the gallery (or, `small`, for a list row at 36 × 50 with
 * 3-point corners); the document icon while it renders or when the document is gone. */
function Cover(props: { entry: LibraryEntry; small?: boolean }) {
  const width = props.small ? 36 : coverWidth(props.entry);
  const height = props.small ? 50 : COVER_HEIGHT;
  /** What to render; outside the foreground with Reduce resource usage on, no new cover starts
   * (Electron's `pagePreview` gives up while `foreground` is false), and one drawn stays. */
  let request: { id: string; pixels: number } | undefined;
  const image = resource(
    () => {
      if (!foreground()) return request;
      request = {
        id: props.entry.id,
        pixels: Math.ceil(width * (props.small ? 1 : MAX_SCALE) * pixelRatio()),
      };
      return request;
    },
    (request) =>
      props.entry.cover ?? Pdf.renderThumbnail(request.id, 0, request.pixels).catch(() => null),
  );
  return (
    <View
      class="items-center justify-center overflow-hidden"
      style={{
        width,
        height,
        borderRadius: props.small ? 3 : 5,
        borderCurve: 'continuous',
        backgroundColor: image() ? '#ffffff' : 'transparent',
        boxShadow: image() ? '0 2px 8px rgba(0,0,0,0.094)' : undefined,
      }}
    >
      <If
        when={image()}
        else={<Icon src={symbols.docText} size={props.small ? 24 : 30} color={colors.secondary} />}
      >
        {(src) => (
          <Image
            testID="recent-cover-image"
            src={src()}
            style={{ width, height, objectFit: 'contain' }}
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
    let left = GALLERY_PADDING;
    const centers = library().map((entry) => {
      const center = left + cardWidth(entry) / 2;
      left += cardWidth(entry) + COVER_GAP;
      return center;
    });
    const widths = library().map(cardWidth);
    const width = widths.length
      ? widths.reduce((sum, value) => sum + value, 0) / widths.length
      : CARD_WIDTH;
    return magicZoomLayout(centers, width, x);
  };
  const lift = ((COVER_HEIGHT + 2 * CARD_PADDING) * (MAX_SCALE - 1)) / 1.6;
  return (
    <Scroll
      testID="recent-gallery"
      horizontal
      style={{
        width: galleryWidth(),
        maxWidth: '100%',
        zIndex: zooming() ? 5 : undefined,
        paddingTop: zooming() ? 296 : undefined,
        marginTop: zooming() ? -292 : undefined,
        pointerEvents: zooming() ? 'none' : undefined,
      }}
      contentStyle={{ flexGrow: 1 }}
    >
      <View
        class="flex-row items-end"
        onMouseMove={(event) => pointer.set(event.position.x)}
        onMouseLeave={() => pointer.set(null)}
        style={{
          gap: COVER_GAP,
          paddingHorizontal: GALLERY_PADDING,
          paddingTop: zooming() ? lift : GALLERY_PADDING,
          paddingBottom: 14,
        }}
      >
        {library().map((entry, index) => {
          const zoom = () => layout()?.[index] ?? { scale: 1, shift: 0 };
          return (
            <View
              role="button"
              testID={`recent-${entry.id}`}
              focusable
              tooltip={documentTitle(entry.title)}
              accessibilityLabel={t('openDocument', { name: entry.title })}
              onPress={() => void openFromLibrary(entry.id)}
              onContextMenu={(event) => openEntryMenu(entry, event.pagePosition)}
              class="items-center justify-center"
              hoverStyle={{ backgroundColor: chrome.raised, borderColor: colors.accent }}
              style={{
                width: cardWidth(entry),
                padding: CARD_PADDING,
                borderWidth: 1,
                borderColor: chrome.border,
                borderRadius: 10,
                borderCurve: 'continuous',
                backgroundColor: zooming() ? solid.chrome : fills.island,
                zIndex: Math.round(zoom().scale * 10),
                transformOrigin: 'bottom',
                transform: [{ translateX: zoom().shift }, { scale: zoom().scale }],
                transitionProperty: 'transform',
                transitionDuration: pointer() === null ? 180 : 60,
                transitionTimingFunction: 'ease-out',
              }}
            >
              <Cover entry={entry} />
              <If when={entry.pinned}>
                <View
                  testID={`recent-pin-${entry.id}`}
                  class="absolute"
                  style={{ top: 10, right: 10, pointerEvents: 'none' }}
                >
                  <Icon src={symbols.pinFill} size={16} color="#636366" />
                </View>
              </If>
            </View>
          );
        })}
      </View>
    </Scroll>
  );
}

/** The recents as a list: Electron's 68-point rows, 6 apart and at most 780 points wide, each with
 * its first page, then the title, page count and Remove. */
function RecentList() {
  return (
    <Scroll
      testID="recent-list"
      class="w-full"
      style={{
        maxWidth: LIST_MAX_WIDTH,
        maxHeight: Math.max(148, (pageAreaHeight() || 700) - toolbarHeight() - 340),
      }}
      contentStyle={{ gap: 6 }}
    >
      <Each of={library()} key={(entry) => entry.id}>
        {(entry) => (
          <View
            role="button"
            testID={`recent-row-${entry().id}`}
            focusable
            tooltip={documentTitle(entry().title)}
            accessibilityLabel={t('openDocument', { name: entry().title })}
            onPress={() => void openFromLibrary(entry().id)}
            class="flex-row items-center"
            hoverStyle={{ backgroundColor: chrome.raised, borderColor: colors.accent }}
            onContextMenu={(event) => openEntryMenu(entry(), event.pagePosition)}
            style={{
              height: LIST_ROW_HEIGHT,
              paddingHorizontal: 14,
              paddingVertical: 8,
              gap: 14,
              borderWidth: 1,
              borderColor: chrome.border,
              borderRadius: 10,
              borderCurve: 'continuous',
              backgroundColor: fills.island,
            }}
          >
            <Cover entry={entry()} small />
            <View class="flex-1" style={{ gap: 1 }}>
              <Text
                class="truncate"
                style={{ fontSize: 13, fontWeight: '500', color: colors.text }}
              >
                {documentTitle(entry().title)}
              </Text>
              <Text style={{ fontSize: 11, color: colors.secondary }}>
                {t('pageCount', { count: entry().pageCount })}
              </Text>
            </View>
            <If when={entry().pinned}>
              <Icon src={symbols.pinFill} size={16} color={colors.secondary} />
            </If>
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
    </Scroll>
  );
}

/** Electron's `.recent-actions` controls: 34 points tall with corners that read as
 * Electron's 12-point squircles (a glass fill under Liquid Glass), a 1-point edge and the raised chrome. */
function headerControl(): Record<string, unknown> {
  return liquidGlass()
    ? {
        height: 34,
        borderRadius: 7,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: glass.rim,
        backgroundColor: glass.fill,
        boxShadow: glass.shadow,
      }
    : {
        height: 34,
        borderRadius: 7,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: chrome.border,
        backgroundColor: fills.island,
        boxShadow: '0 1px 2px rgba(0,0,0,0.08)',
      };
}

/** Gallery / List, as Electron's `.recent-view-switch`: two 34 × 26 icon segments 2 apart in a
 * 3-point inset box, the chosen one raised. */
function ViewSwitch() {
  const option = (value: 'grid' | 'list', label: string, icon: typeof symbols.docText) => {
    const chosen = () => general().recentsView === value;
    return (
      <View
        role="radio"
        testID={`recent-view-${value}`}
        accessibilityLabel={label}
        accessibilityState={{ checked: chosen() }}
        tooltip={label}
        onPress={() => setGeneral('recentsView', value)}
        class="items-center justify-center"
        style={{
          width: 34,
          height: 26,
          borderRadius: 4,
          borderCurve: 'continuous',
          backgroundColor: chosen() ? chrome.raised : 'transparent',
          boxShadow: chosen() ? '0 1px 3px rgba(0,0,0,0.125)' : undefined,
        }}
      >
        <Icon src={icon} size={18} color={chosen() ? colors.text : colors.secondary} />
      </View>
    );
  };
  return (
    <View
      role="radiogroup"
      accessibilityLabel={t('recentView')}
      class="flex-row items-center"
      style={{ ...headerControl(), padding: 3, gap: 2 }}
    >
      {option('grid', t('recentGallery'), recentGrid)}
      {option('list', t('recentList'), recentList)}
    </View>
  );
}

/** Electron's Opening PDF…: a busy dot and the words, in the middle of the page area. */
function OpeningStatus() {
  return (
    <View
      testID="document-opening"
      role="status"
      class="flex-1 flex-row items-center justify-center"
      style={{ backgroundColor: fills.pageArea, paddingTop: toolbarHeight(), gap: 8 }}
    >
      <TitlebarWash surface="page" />
      <View
        style={{
          width: 6,
          height: 6,
          borderRadius: 3,
          borderCurve: 'continuous',
          backgroundColor: '#e8a431',
        }}
      />
      <Text style={{ fontSize: 13, color: colors.secondary }}>{t('openingPdf')}</Text>
    </View>
  );
}

/** The start page: Open PDF… and the recent documents, as a gallery of covers or a list; while a
 * document opens, Opening PDF… instead. */
export function LibraryView() {
  return (
    <If when={!opening()} else={<OpeningStatus />}>
      <StartPage />
    </If>
  );
}

function StartPage() {
  const compact = () => pageAreaWidth() > 0 && pageAreaWidth() <= 700;
  const narrow = () => pageAreaWidth() > 0 && pageAreaWidth() <= 420;
  return (
    <View
      testID="library"
      class="flex-1 items-center justify-center"
      style={{
        backgroundColor: fills.pageArea,
        paddingTop: toolbarHeight() + (pageAreaHeight() > 0 && pageAreaHeight() < 600 ? 12 : 24),
        paddingBottom: pageAreaHeight() > 0 && pageAreaHeight() < 600 ? 12 : 24,
        paddingHorizontal: compact() ? 14 : 24,
        gap: pageAreaHeight() > 0 && pageAreaHeight() < 600 ? 12 : 18,
        minHeight: 0,
      }}
      onLayout={(event) => {
        pageAreaWidth.set(event.bounds.size.width);
        pageAreaHeight.set(event.bounds.size.height);
      }}
    >
      <TitlebarWash surface="page" />
      <View class="items-center justify-center" style={{ width: 58, height: 68, marginBottom: 15 }}>
        <Icon src={symbols.docText} size={52} color={colors.accent} />
      </View>
      <View
        role="button"
        onPress={() => void openFromPicker()}
        class="flex-row items-center rounded-[7px] corner-squircle bg-[#007aff] active:bg-[#006ae0]"
        style={{ height: 32, paddingHorizontal: 14, gap: 4 }}
      >
        <Icon src={symbols.docBadgePlus} size={22} color="#ffffff" />
        <Text style={{ fontSize: 13, fontWeight: '500', color: '#ffffff' }}>{t('openPdf')}</Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>
        {t('description')}
      </Text>
      <If when={library().length === 0}>
        <View
          role="button"
          testID="sample-document"
          onPress={() => void openSample()}
          class="items-center justify-center rounded-[5px] corner-squircle"
          style={{ height: 24, paddingHorizontal: 7 }}
        >
          <Text style={{ fontSize: 13, color: colors.accent }}>{t('sample')}</Text>
        </View>
      </If>
      <If when={library().length > 0}>
        <View
          testID="recent"
          class="items-start"
          style={{
            marginTop: 28,
            maxWidth: '100%',
            width: general().recentsView === 'list' ? LIST_MAX_WIDTH : undefined,
          }}
        >
          <View
            testID="recent-heading"
            class="flex-row items-center justify-between self-stretch"
            style={{ gap: narrow() ? 8 : 16, marginBottom: 14 }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: '600',
                letterSpacing: -0.35,
                color: colors.secondary,
              }}
            >
              {t('recent')}
            </Text>
            <View class="flex-row items-center" style={{ gap: narrow() ? 6 : 10 }}>
              <View
                role="button"
                testID="clear-recents"
                onPress={() => void clearLibrary()}
                class="items-center justify-center"
                hoverStyle={{ backgroundColor: chrome.raised }}
                activeStyle={{ backgroundColor: chrome.pressed }}
                style={{ ...headerControl(), paddingHorizontal: narrow() ? 10 : 14 }}
              >
                <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>
                  {t('clearRecents')}
                </Text>
              </View>
              <ViewSwitch />
            </View>
          </View>
          <If when={general().recentsView === 'grid'} else={<RecentList />}>
            <Gallery />
          </If>
        </View>
      </If>
    </View>
  );
}
