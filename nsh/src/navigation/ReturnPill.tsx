import { Image, Text, View } from 'nsh';
import returnIcon from '../../assets/symbols/arrow-return.svg';
import linkIcon from '../../assets/symbols/link@2x.png';
import { islandStyle } from '../reader/FloatingTools';
import { ms } from '../shell/motion';
import { colors } from '../shell/theme';
import { Icon } from '../ui';
import { referenceReturn, returnFromReference } from './history';
import { canCreateQuickLink, createQuickLink } from './quick-links';
import { navText } from './strings';

/** Electron's `.reference-return-actions`: a page-navigator capsule at the bottom left of the
 * page area, "Return to page N" beside a return arrow, while a followed link's page (or a search
 * match) is in view; while a search shows a match, a link button beside it links that match with
 * where the reader came from (`.quick-return-create`). Both fade in and out over 200 ms, as
 * Electron's `reference-return` transition. */
export function ReturnPill() {
  let lastPage = 1;
  const page = () => {
    const entry = referenceReturn();
    if (entry) lastPage = entry.origin.page + 1;
    return lastPage;
  };
  const shown = () => referenceReturn() !== null;
  const fade = (visible: boolean) =>
    ({
      opacity: visible ? 1 : 0,
      pointerEvents: visible ? 'auto' : 'none',
      transitionProperty: 'opacity',
      transitionDuration: ms(200),
      transitionTimingFunction: 'ease',
    }) as const;
  return (
    <View
      class="absolute flex-row items-center"
      style={{ left: 22, bottom: 22, gap: 8, pointerEvents: 'box-none' }}
    >
      <View
        testID="reference-return"
        role="button"
        accessibilityLabel={navText('returnToPosition')}
        tooltip={`${navText('returnToPosition')} (⌘⌫)`}
        onPress={returnFromReference}
        class="flex-row items-center"
        hoverStyle={{ opacity: 0.92 }}
        style={{
          ...islandStyle(),
          gap: 8,
          paddingVertical: 8,
          paddingHorizontal: 12,
          ...fade(shown()),
        }}
      >
        <Icon src={returnIcon} size={20} color={colors.text} />
        <Text style={{ fontSize: 12, lineHeight: 20, color: colors.text }}>
          {navText('returnToPage', { page: page() })}
        </Text>
      </View>
      <View
        testID="quick-link-create"
        role="button"
        accessibilityLabel={navText('createQuickLink')}
        tooltip={navText('createQuickLink')}
        onPress={() => void createQuickLink()}
        class="items-center justify-center"
        hoverStyle={{ opacity: 0.92 }}
        style={{
          ...islandStyle(),
          width: 40,
          height: 40,
          padding: 0,
          ...fade(canCreateQuickLink()),
        }}
      >
        <Image src={linkIcon} style={{ width: 20, height: 20, tintColor: colors.text }} />
      </View>
    </View>
  );
}
