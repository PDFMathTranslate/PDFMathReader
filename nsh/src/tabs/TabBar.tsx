import {
  colorScheme,
  effect,
  Image,
  PanResponder,
  Scroll,
  type ScrollRef,
  signal,
  Text,
  untracked,
  View,
} from 'nsh';
import { Menu } from 'nsh/desktop';
import {
  activeTab,
  closeOtherTabs,
  closeTab,
  moveTab,
  newTab,
  selectTab,
  type Tab,
  TAB_BAR_HEIGHT,
  tabs,
} from '../session';
import { t } from '../shell/strings';
import { documentTitle } from '../shell/Toolbar';
import { TOOLBAR_HEIGHT } from '../shell/theme';
import closeIcon from './icons/close.svg';
import plusIcon from './icons/plus.svg';
import { tabText } from './strings';

const TRACK_HEIGHT = 28;
const TRACK_PADDING = 2;
const TAB_HEIGHT = 24;
const TAB_MIN_WIDTH = 100;
/** How far the pointer moves before a press on a tab becomes a drag, as in Electron. */
const DRAG_THRESHOLD = 4;
const light = {
  track: 'rgba(0,0,0,0.055)',
  hover: 'rgba(0,0,0,0.045)',
  closeHover: 'rgba(0,0,0,0.08)',
  newHover: 'rgba(0,0,0,0.1)',
  text: 'rgba(0,0,0,0.55)',
  active: '#ffffff',
  activeText: 'rgba(0,0,0,0.85)',
  newText: 'rgba(0,0,0,0.6)',
};
const dark: typeof light = {
  track: 'rgba(255,255,255,0.075)',
  hover: 'rgba(255,255,255,0.06)',
  closeHover: 'rgba(255,255,255,0.06)',
  newHover: 'rgba(255,255,255,0.14)',
  text: 'rgba(255,255,255,0.6)',
  active: 'rgba(255,255,255,0.17)',
  activeText: 'rgba(255,255,255,0.92)',
  newText: 'rgba(255,255,255,0.6)',
};
/** The Electron tab bar's colors for the current appearance. */
const tone = () => (colorScheme() === 'dark' ? dark : light);

/** What a tab is called: its document's file name, or the app's name on the start page. */
export function tabTitle(tab: Tab): string {
  const doc = tab.document();
  return doc ? documentTitle(doc.title) : t('appName');
}

function showTabMenu(tab: Tab) {
  void Menu.popup([
    { label: tabText('closeTab'), onSelect: () => closeTab(tab) },
    {
      label: tabText('closeOtherTabs'),
      disabled: tabs().length < 2,
      onSelect: () => closeOtherTabs(tab),
    },
  ]);
}

/** A tab being dragged: where it was, where it would land and how far it has moved. */
interface TabDrag {
  id: number;
  from: number;
  to: number;
  offset: number;
}

const tabDrag = signal<TabDrag | null>(null);

/** How far the tab at `index` is drawn from its place while a tab is dragged: the dragged tab
 * follows the pointer, the ones between its place and where it would land slide aside. */
function dragShift(index: number, width: number): number {
  const drag = tabDrag();
  if (!drag) return 0;
  if (index === drag.from) return drag.offset;
  if (drag.from < index && index <= drag.to) return -width;
  if (drag.to <= index && index < drag.from) return width;
  return 0;
}

/** Pointer-driven reordering, as in Electron's tab bar (and Finder's): a horizontal drag past
 * 4 points picks the tab up, releasing drops it where its middle is. */
function dragHandlers(tab: () => Tab, index: () => number, width: () => number) {
  return PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) =>
      Math.abs(gesture.dx) > DRAG_THRESHOLD && Math.abs(gesture.dx) >= Math.abs(gesture.dy),
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      const from = untracked(index);
      tabDrag.set({ id: untracked(tab).id, from, to: from, offset: 0 });
    },
    onPanResponderMove: (_, gesture) => {
      const drag = untracked(tabDrag);
      if (!drag) return;
      const last = untracked(tabs).length - 1;
      const center = drag.from + gesture.dx / untracked(width);
      let to = drag.from;
      while (to < last && center > to + 1) to += 1;
      while (to > 0 && center < to - 1) to -= 1;
      tabDrag.set({ ...drag, to, offset: gesture.dx });
    },
    onPanResponderRelease: () => {
      const drag = untracked(tabDrag);
      tabDrag.set(null);
      if (drag && drag.to !== drag.from) moveTab(untracked(tab), drag.to);
    },
    onPanResponderTerminate: () => tabDrag.set(null),
  }).panHandlers;
}

function TabItem(props: { tab: () => Tab; index: () => number; width: () => number }) {
  const hovered = signal(false);
  const active = () => activeTab() === props.tab();
  const dragging = () => tabDrag()?.id === props.tab().id;
  return (
    <View
      {...dragHandlers(props.tab, props.index, props.width)}
      testID={`tab-${props.index() + 1}`}
      role="tab"
      accessibilityLabel={tabTitle(props.tab())}
      accessibilityState={{ selected: active() }}
      tooltip={tabTitle(props.tab())}
      onPress={() => selectTab(props.tab())}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onAuxClick={(event) => event.button === 'middle' && closeTab(props.tab())}
      onContextMenu={() => showTabMenu(props.tab())}
      class="items-center justify-center"
      style={{
        width: props.width(),
        height: TAB_HEIGHT,
        paddingHorizontal: 26,
        borderRadius: TAB_HEIGHT / 2,
        backgroundColor: active() ? tone().active : hovered() ? tone().hover : 'transparent',
        boxShadow: active()
          ? '0 0 0 0.5px rgb(0 0 0 / 0.06), 0 1px 2px rgb(0 0 0 / 0.1)'
          : undefined,
        zIndex: dragging() ? 1 : 0,
        transform: [{ translateX: dragShift(props.index(), props.width()) }],
        transitionProperty: tabDrag() && !dragging() ? 'transform' : 'none',
        transitionDuration: 180,
        transitionTimingFunction: 'ease-out',
      }}
    >
      <If when={hovered()}>
        <View
          testID={`tab-close-${props.index() + 1}`}
          role="button"
          accessibilityLabel={tabText('closeTab')}
          tooltip={tabText('closeTab')}
          onPress={() => closeTab(props.tab())}
          class="absolute items-center justify-center rounded-[4px]"
          hoverStyle={{ backgroundColor: tone().closeHover }}
          style={{ left: 5, top: (TAB_HEIGHT - 16) / 2, width: 16, height: 16 }}
        >
          <Image
            src={closeIcon}
            style={{
              width: 8,
              height: 8,
              tintColor: active() ? tone().activeText : tone().text,
            }}
          />
        </View>
      </If>
      <Text
        class="truncate"
        style={{
          fontSize: 12,
          fontWeight: '500',
          color: active() ? tone().activeText : tone().text,
        }}
      >
        {tabTitle(props.tab())}
      </Text>
    </View>
  );
}

/** The Finder-style tab bar under the toolbar's controls, shown while two or more tabs are open:
 * the tabs share a rounded track and grow to fill it, at least 100 points wide each, and the track
 * scrolls sideways when they do not fit. */
export function TabBar() {
  let scroller: ScrollRef | undefined;
  const trackWidth = signal(0);
  const scrollX = signal(0);
  const inner = () => Math.max(0, trackWidth() - 2 * TRACK_PADDING);
  const tabWidth = () => Math.max(TAB_MIN_WIDTH, inner() / Math.max(1, tabs().length));

  effect(() => {
    const index = tabs().indexOf(activeTab());
    const width = tabWidth();
    const visible = inner();
    if (index < 0 || visible <= 0) return;
    const start = index * width;
    const offset = untracked(scrollX);
    if (start < offset) scroller?.scrollTo({ x: start, animated: true });
    else if (start + width > offset + visible)
      scroller?.scrollTo({ x: start + width - visible, animated: true });
  });

  return (
    <View
      testID="tab-bar"
      class="absolute left-0 right-0 flex-row items-center"
      style={{
        top: TOOLBAR_HEIGHT,
        height: TAB_BAR_HEIGHT,
        paddingHorizontal: 12,
        paddingBottom: 6,
        gap: 8,
      }}
    >
      <View
        testID="tab-track"
        role="tablist"
        accessibilityLabel={tabText('window')}
        desktop={{ windowDrag: false }}
        onLayout={(event) => trackWidth.set(event.bounds.size.width)}
        class="flex-1 overflow-hidden"
        style={{
          minWidth: 0,
          height: TRACK_HEIGHT,
          padding: TRACK_PADDING,
          borderRadius: TRACK_HEIGHT / 2,
          backgroundColor: tone().track,
        }}
      >
        <Scroll
          ref={(node: ScrollRef) => (scroller = node)}
          horizontal
          scrollbar={false}
          class="flex-1"
          onScroll={(event) => scrollX.set(event.offset.x)}
        >
          <View class="flex-row">
            <Each of={tabs()} key={(tab: Tab) => tab.id}>
              {(tab, index) => <TabItem tab={tab} index={index} width={tabWidth} />}
            </Each>
          </View>
        </Scroll>
      </View>
      <View
        testID="new-tab"
        role="button"
        accessibilityLabel={tabText('newTab')}
        tooltip={tabText('newTab')}
        desktop={{ windowDrag: false }}
        onPress={() => newTab()}
        class="items-center justify-center rounded-full"
        hoverStyle={{ backgroundColor: tone().newHover }}
        style={{ width: TRACK_HEIGHT, height: TRACK_HEIGHT, backgroundColor: tone().track }}
      >
        <Image src={plusIcon} style={{ width: 12, height: 12, tintColor: tone().newText }} />
      </View>
    </View>
  );
}
