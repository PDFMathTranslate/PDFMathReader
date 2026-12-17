import {
  cleanup,
  effect,
  Image,
  type InputRef,
  keymap,
  signal,
  Text,
  untracked,
  View,
  type ViewRef,
} from 'nsh';
import { Input } from 'nsh/base';
import type { PdfInfo } from 'pdf-native';
import { targetLanguage } from '../languages';
import { searchOpen, toolbarHeight } from '../session';
import { symbols } from '../shell/symbols';
import { createFocusGroup, HORIZONTAL_WRAP_ENDS } from '../shell/focus-group';
import { preferences } from '../settings/preferences';
import { cards, chrome, colors, solid } from '../shell/theme';
import { showTranslations } from '../translation/state';
import { Icon } from '../ui';
import { glassStyle, PANEL_OUT_MS, panelMotion, presence } from '../ui-glass';
import {
  clearSearch,
  scheduleSearch,
  SEARCH_MODES,
  searchFor,
  stepMatch,
  type DocumentSearch,
} from './state';
import { s } from './strings';

const focusRequests = signal(0);

/** Find (⌘F) while the bar is already open: puts the focus back in its field, the query selected. */
export function focusSearchField(): void {
  focusRequests.update((count) => count + 1);
}

/** The card's style, read in JSX so it follows the appearance: a Liquid Glass panel at the
 * Electron search card's geometry. */
const cardStyle = () => ({
  ...glassStyle('popover'),
  right: 14,
  width: 360,
  padding: 14,
  gap: 12,
  borderRadius: 16,
  ...(preferences().reduceTransparency ? { backgroundColor: solid.chrome } : {}),
});

/** ← and →, Home and End across the search modes, as Electron's `moveMode`. */
const modeArrows = createFocusGroup(HORIZONTAL_WRAP_ENDS);

function ModeControl(props: { search: () => DocumentSearch }) {
  return (
    <View
      testID="search-modes"
      role="radiogroup"
      accessibilityLabel={s('mode')}
      class="flex-row"
      style={{
        gap: 2,
        padding: 3,
        minHeight: 32,
        borderRadius: 8,
        backgroundColor: cards.segmentTrack,
        boxShadow: 'inset 0 0 0 1px rgba(128,128,128,0.1)',
      }}
    >
      <Each of={[...SEARCH_MODES]} key={(mode) => mode}>
        {(mode) => {
          const selected = () => props.search().mode() === mode();
          const index = () => SEARCH_MODES.indexOf(mode());
          let node: ViewRef | undefined;
          cleanup(() => modeArrows.release(untracked(index), node));
          return (
            <View
              testID={`search-mode-${mode()}`}
              role="radio"
              focusable
              ref={(view: ViewRef) => {
                node = view;
                modeArrows.register(untracked(index), view);
              }}
              {...modeArrows.focusHandlers(
                index,
                () => SEARCH_MODES.length,
                (target) => props.search().mode.set(SEARCH_MODES[target]),
              )}
              accessibilityLabel={s(mode())}
              accessibilityState={{ checked: selected() }}
              onPress={() => {
                node?.focus();
                props.search().mode.set(mode());
              }}
              class="flex-1 items-center justify-center"
              style={{
                minHeight: 26,
                paddingHorizontal: 10,
                borderRadius: 6,
                backgroundColor: selected() ? cards.segment : 'transparent',
                boxShadow: selected() ? '0 1px 3px rgba(0,0,0,0.14)' : undefined,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: selected() ? colors.text : colors.secondary,
                }}
              >
                {s(mode())}
              </Text>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

function NavButton(props: {
  testID: string;
  label: string;
  icon: (typeof symbols)['searchNext'];
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: props.disabled }}
      onPress={() => !props.disabled && props.onPress()}
      class="items-center justify-center"
      hoverStyle={{ backgroundColor: chrome.pressed }}
      style={{ width: 29.5, height: 30, opacity: props.disabled ? 0.5 : 1 }}
    >
      <Image src={props.icon} style={{ width: 12, height: 16, tintColor: colors.text }} />
    </View>
  );
}

/** The search bar over the pages' top right corner, shown while
 * `searchOpen()`: a search field, the match mode, the count, previous and
 * next, Done. It comes and goes with Electron's `settings-motion` (180 ms in,
 * 140 ms out). Return goes to the next match, Shift-Return (or ⇧⌘G) to the
 * previous one, Escape closes. The query is kept per document; closing
 * clears the highlights. */
export function SearchBar(props: { doc: () => PdfInfo }) {
  let field: InputRef | undefined;
  /** Whether the field has focus: Electron's `:focus-within` ring. */
  const fieldFocused = signal(false);
  let composing = false;
  const search = () => searchFor(props.doc().id);
  const close = () => searchOpen.set(false);
  const step = (delta: number) => stepMatch(props.doc().id, delta);

  effect(() => {
    const doc = props.doc();
    const current = search();
    current.query();
    current.mode();
    showTranslations();
    targetLanguage();
    if (!searchOpen()) clearSearch(doc.id);
    else if (!composing) scheduleSearch(doc);
  });

  effect(() => {
    if (!focusRequests() || !searchOpen()) return;
    untracked(() => {
      field?.focus();
      field?.setSelection(0, search().query().length);
    });
  });

  effect(() => {
    if (!searchOpen()) return;
    return keymap.bind(
      {
        escape: close,
        'shift+enter': () => step(-1),
        'mod+g': () => step(1),
        'mod+shift+g': () => step(-1),
      },
      { when: 'always' },
    );
  });

  const status = () => {
    const current = search();
    const failure = current.failure();
    if (failure) return s(failure);
    if (current.busy()) return s('searching');
    if (!current.query().trim()) return '';
    const hits = current.hits();
    if (!hits.length) return s('noMatches');
    return s('foundPages', { count: current.byPage().size });
  };

  const shown = presence(() => searchOpen() || null, PANEL_OUT_MS);

  return (
    <If when={shown.value()}>
      {() => {
        const motion = panelMotion(shown.closing);
        return (
          <View
            testID="search-bar"
            role="search"
            class="absolute"
            style={{ ...cardStyle(), top: toolbarHeight() + 10, ...motion }}
          >
            <View
              class="flex-row items-center"
              style={{
                height: 40,
                gap: 2,
                paddingLeft: 11.5,
                paddingRight: 8,
                borderRadius: 999,
                backgroundColor: cards.field,
                boxShadow: fieldFocused()
                  ? '0 0 0 3px rgba(107,136,151,0.72)'
                  : `0 0 0 1px ${cards.fieldBorder}`,
              }}
            >
              <Icon src={symbols.magnifyingglass} size={21} color={colors.text} />
              <Input
                testID="search-field"
                ref={(node) => (field = node)}
                autoFocus
                value={search().query()}
                placeholder={showTranslations() ? s('searchTranslation') : s('searchOriginal')}
                accessibilityLabel={s('documentText')}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                submitBehavior="submit"
                onFocus={() => fieldFocused.set(true)}
                onBlur={() => fieldFocused.set(false)}
                onChange={({ value }) => search().query.set(value)}
                onCompositionChange={(event) => {
                  composing = event.composing;
                  if (!composing) scheduleSearch(props.doc());
                }}
                onSubmit={() => step(1)}
                class="flex-1"
                style={{ fontSize: 15, color: colors.text, backgroundColor: 'transparent' }}
              />
              <If when={search().query() !== ''}>
                <View
                  role="button"
                  testID="search-clear"
                  accessibilityLabel={s('clear')}
                  onPress={() => {
                    search().query.set('');
                    field?.focus();
                  }}
                  class="items-center justify-center rounded-full"
                  style={{ width: 20, height: 20, backgroundColor: cards.clearButton }}
                >
                  <Icon src={symbols.xmark} size={9} color="#ffffff" />
                </View>
              </If>
            </View>
            <ModeControl search={search} />
            <View class="flex-row items-center" style={{ gap: 10, minHeight: 30 }}>
              <Text
                testID="search-count"
                class="flex-1"
                style={{ fontSize: 13, color: colors.secondary }}
              >
                {status()}
              </Text>
              <View
                role="group"
                accessibilityLabel={s('documentText')}
                class="flex-row items-center"
                style={{ borderRadius: 8, backgroundColor: chrome.hover, overflow: 'hidden' }}
              >
                <NavButton
                  testID="search-previous"
                  label={s('previousMatch')}
                  icon={symbols.searchPrevious}
                  disabled={!search().hits().length}
                  onPress={() => step(-1)}
                />
                <View
                  style={{
                    width: 1,
                    height: 18,
                    backgroundColor: cards.divider,
                    opacity: search().hits().length ? 1 : 0.5,
                  }}
                />
                <NavButton
                  testID="search-next"
                  label={s('nextMatch')}
                  icon={symbols.searchNext}
                  disabled={!search().hits().length}
                  onPress={() => step(1)}
                />
              </View>
              <View
                role="button"
                testID="search-done"
                accessibilityLabel={s('close')}
                onPress={close}
                class="items-center justify-center"
                hoverStyle={{ backgroundColor: chrome.pressed }}
                style={{
                  height: 30,
                  paddingHorizontal: 14,
                  borderRadius: 8,
                  backgroundColor: chrome.hover,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: 600, color: colors.text }}>
                  {s('done')}
                </Text>
              </View>
            </View>
          </View>
        );
      }}
    </If>
  );
}
