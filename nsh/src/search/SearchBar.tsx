import { effect, type InputRef, keymap, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import type { PdfInfo } from 'pdf-native';
import { targetLanguage } from '../languages';
import { searchOpen, toolbarHeight } from '../session';
import { symbols } from '../shell/symbols';
import { colors } from '../shell/theme';
import { showTranslations } from '../translation/state';
import { Icon } from '../ui';
import {
  clearSearch,
  scheduleSearch,
  SEARCH_MODES,
  searchFor,
  stepMatch,
  type DocumentSearch,
} from './state';
import { s } from './strings';

const CHROME_HOVER = 'rgba(29,29,31,0.06)';

const cardStyle = {
  right: 14,
  width: 360,
  padding: 14,
  gap: 12,
  borderRadius: 16,
  backgroundColor: 'rgba(252,252,252,0.94)',
  backdropFilter: 'blur(20px)',
  borderWidth: 1,
  borderColor: 'rgba(0,0,0,0.08)',
  boxShadow: '0 8px 28px rgba(0,0,0,0.16)',
} as const;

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
        borderRadius: 999,
        backgroundColor: 'rgba(29,29,31,0.07)',
      }}
    >
      <Each of={[...SEARCH_MODES]} key={(mode) => mode}>
        {(mode) => {
          const selected = () => props.search().mode() === mode();
          return (
            <View
              testID={`search-mode-${mode()}`}
              role="radio"
              accessibilityLabel={s(mode())}
              accessibilityState={{ checked: selected() }}
              onPress={() => props.search().mode.set(mode())}
              class="flex-1 items-center justify-center"
              style={{
                minHeight: 26,
                paddingHorizontal: 10,
                borderRadius: 999,
                backgroundColor: selected() ? '#ffffff' : 'transparent',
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
  icon: (typeof symbols)['chevronUp'];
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
      class="items-center justify-center hover:bg-[rgba(29,29,31,0.11)]"
      style={{ width: 32, height: 30, opacity: props.disabled ? 0.4 : 1 }}
    >
      <Icon src={props.icon} size={14} color={colors.text} />
    </View>
  );
}

/** The search bar over the pages' top right corner, shown while
 * `searchOpen()`: a search field, the match mode, the count, previous and
 * next, Done. Return goes to the next match, Shift-Return (or ⇧⌘G) to the
 * previous one, Escape closes. The query is kept per document; closing
 * clears the highlights. */
export function SearchBar(props: { doc: () => PdfInfo }) {
  let field: InputRef | undefined;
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
    if (!current.query().trim()) return '';
    const hits = current.hits();
    if (!hits.length) return current.busy() ? s('searching') : s('noMatches');
    return s('found', {
      current: current.index() + 1,
      total: hits.length,
      pages: current.byPage().size,
    });
  };

  return (
    <If when={searchOpen()}>
      <View
        testID="search-bar"
        role="search"
        class="absolute"
        style={{ ...cardStyle, top: toolbarHeight() + 10 }}
      >
        <View
          class="flex-row items-center"
          style={{
            height: 40,
            gap: 8,
            paddingLeft: 14,
            paddingRight: 8,
            borderRadius: 999,
            backgroundColor: '#ffffff',
            borderWidth: 1,
            borderColor: 'rgba(128,128,128,0.3)',
          }}
        >
          <Icon src={symbols.magnifyingglass} size={16} />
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
              style={{ width: 20, height: 20, backgroundColor: 'rgba(0,0,0,0.22)' }}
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
            style={{ borderRadius: 8, backgroundColor: CHROME_HOVER, overflow: 'hidden' }}
          >
            <NavButton
              testID="search-previous"
              label={s('previousMatch')}
              icon={symbols.chevronUp}
              disabled={!search().hits().length}
              onPress={() => step(-1)}
            />
            <View style={{ width: 1, height: 18, backgroundColor: 'rgba(104,104,109,0.4)' }} />
            <NavButton
              testID="search-next"
              label={s('nextMatch')}
              icon={symbols.chevronDown}
              disabled={!search().hits().length}
              onPress={() => step(1)}
            />
          </View>
          <View
            role="button"
            testID="search-done"
            accessibilityLabel={s('close')}
            onPress={close}
            class="items-center justify-center hover:bg-[rgba(29,29,31,0.11)]"
            style={{
              height: 30,
              paddingHorizontal: 14,
              borderRadius: 8,
              backgroundColor: CHROME_HOVER,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: 600, color: colors.text }}>{s('done')}</Text>
          </View>
        </View>
      </View>
    </If>
  );
}
