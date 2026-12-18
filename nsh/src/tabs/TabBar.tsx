import {
  cleanup,
  colorScheme,
  createMotion,
  effect,
  Image,
  PanResponder,
  type Point,
  Scroll,
  type ScrollRef,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
} from 'nsh';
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
import {
  changeTabs,
  ms,
  slow,
  TAB_BAR_MS,
  TAB_CLOSE_MS,
  TAB_COLOR_MS,
  TAB_EASE,
  TAB_MOVE_MS,
} from '../shell/motion';
import { menuText } from '../shell/menu-strings';
import { t } from '../shell/strings';
import { moveTabToWindow } from '../shell/windows';
import { documentTitle } from '../shell/Toolbar';
import { TOOLBAR_HEIGHT } from '../shell/theme';
import { createFocusGroup, HORIZONTAL_WRAP } from '../shell/focus-group';
import closeIcon from './icons/close.svg';
import plusIcon from './icons/plus.svg';
import { tabText } from './strings';
import { popupGlassMenu } from '../ui-glass';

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

/** A tab's context menu, in the app's glass menu as Electron's `.reader-glass-menu`: the arrow
 * keys, Return and Escape work in it. */
function showTabMenu(tab: Tab, at: Point) {
  popupGlassMenu(
    [
      {
        label: tabText('closeTab'),
        testID: 'tab-menu-close',
        onSelect: () => changeTabs(() => closeTab(tab)),
      },
      {
        label: tabText('closeOtherTabs'),
        testID: 'tab-menu-close-others',
        disabled: tabs().length < 2,
        onSelect: () => changeTabs(() => closeOtherTabs(tab)),
      },
      'separator',
      {
        label: menuText('moveTabToNewWindow'),
        testID: 'tab-menu-move-to-window',
        disabled: tabs().length < 2,
        onSelect: () => moveTabToWindow(tab),
      },
    ],
    at,
  );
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

/** A hovered tab's close button, fading in over Electron's 120 ms. */
function CloseButton(props: { tab: () => Tab; index: () => number; active: () => boolean }) {
  const appear = createMotion({
    enter: { duration: slow(TAB_CLOSE_MS), keyframes: { opacity: [0, 1] } },
  });
  return (
    <View
      testID={`tab-close-${props.index() + 1}`}
      role="button"
      accessibilityLabel={tabText('closeTab')}
      tooltip={tabText('closeTab')}
      onPress={() => changeTabs(() => closeTab(props.tab()))}
      class="absolute items-center justify-center rounded-[4px] corner-squircle"
      hoverStyle={{ backgroundColor: tone().closeHover }}
      style={{
        left: 5,
        top: (TAB_HEIGHT - 16) / 2,
        width: 16,
        height: 16,
        ...appear.style,
      }}
    >
      <Image
        src={closeIcon}
        style={{
          width: 8,
          height: 8,
          tintColor: props.active() ? tone().activeText : tone().text,
        }}
      />
    </View>
  );
}

/** A tab, timed as Electron's `.window-tab`: its fill and text change over 140 ms, and while
 * another tab is dragged it slides aside over 180 ms; the dragged one follows the pointer. */
/** ← and → between the focused tab and its neighbours, as Electron's `keySelect`. */
const tabArrows = createFocusGroup(HORIZONTAL_WRAP);

function TabItem(props: { tab: () => Tab; index: () => number; width: () => number }) {
  const hovered = signal(false);
  const active = () => activeTab() === props.tab();
  const dragging = () => tabDrag()?.id === props.tab().id;
  const sliding = () => tabDrag() !== null && !dragging();
  let node: ViewRef | undefined;
  cleanup(() => tabArrows.release(untracked(props.index), node));
  effect(() => {
    const index = props.index();
    if (node) untracked(() => tabArrows.register(index, node!));
  });
  return (
    <View
      {...dragHandlers(props.tab, props.index, props.width)}
      testID={`tab-${props.index() + 1}`}
      role="tab"
      focusable
      ref={(view: ViewRef) => {
        node = view;
        tabArrows.register(untracked(props.index), view);
      }}
      {...tabArrows.focusHandlers(props.index, () => tabs().length)}
      accessibilityLabel={tabTitle(props.tab())}
      accessibilityState={{ selected: active() }}
      tooltip={tabTitle(props.tab())}
      onPress={() => {
        node?.focus();
        selectTab(props.tab());
      }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onAuxClick={(event) => event.button === 'middle' && changeTabs(() => closeTab(props.tab()))}
      onContextMenu={(event) => showTabMenu(props.tab(), event.pagePosition)}
      class="items-center justify-center"
      style={{
        width: props.width(),
        height: TAB_HEIGHT,
        paddingHorizontal: 26,
        borderRadius: TAB_HEIGHT / 2,
        borderCurve: 'continuous',
        backgroundColor: active() ? tone().active : hovered() ? tone().hover : 'transparent',
        boxShadow: active()
          ? '0 0 0 0.5px rgb(0 0 0 / 0.06), 0 1px 2px rgb(0 0 0 / 0.1)'
          : undefined,
        zIndex: dragging() ? 1 : 0,
        transform: [{ translateX: dragShift(props.index(), props.width()) }],
        transitionProperty: sliding() ? 'transform' : dragging() ? 'none' : 'colors, boxShadow',
        transitionDuration: ms(sliding() ? TAB_MOVE_MS : TAB_COLOR_MS),
        transitionTimingFunction: sliding() ? TAB_EASE : 'ease',
      }}
    >
      <If when={hovered()}>
        <CloseButton tab={props.tab} index={props.index} active={active} />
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
 * scrolls sideways when they do not fit. It fades in over 200 ms as the second tab opens
 * (Electron's `window-tab-bar-in`); opening and closing tabs here glide the others to their new
 * widths. The track keeps Electron's plain fill inside the titlebar's glass. */
export function TabBar() {
  const appear = createMotion({
    enter: {
      duration: slow(TAB_BAR_MS),
      keyframes: { opacity: [{ value: 0, easing: 'easeOut' }, 1] },
    },
  });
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
        ...appear.style,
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
          borderCurve: 'continuous',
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
        onPress={() => changeTabs(() => newTab())}
        class="items-center justify-center rounded-full"
        hoverStyle={{ backgroundColor: tone().newHover }}
        activeStyle={{ transform: [{ scale: 0.97 }] }}
        style={{
          width: TRACK_HEIGHT,
          height: TRACK_HEIGHT,
          backgroundColor: tone().track,
          transitionProperty: 'colors, transform',
          transitionDuration: ms(TAB_COLOR_MS),
          transitionTimingFunction: 'ease',
        }}
      >
        <Image src={plusIcon} style={{ width: 12, height: 12, tintColor: tone().newText }} />
      </View>
    </View>
  );
}
