import { Text, View } from 'nsh';
import { forget, library } from './library';
import { openFromLibrary, openFromPicker, toolbarHeight } from './session';
import { t } from './shell/strings';
import { symbols } from './shell/symbols';
import { chrome, colors, fills } from './shell/theme';
import { Icon, IconButton } from './ui';
import { documentTitle } from './shell/Toolbar';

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
        <View testID="recent" class="w-full max-w-[560px]" style={{ gap: 4, marginTop: 12 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: colors.text, marginBottom: 4 }}>
            {t('recent')}
          </Text>
          <Each of={library()} key={(entry) => entry.id}>
            {(entry) => (
              <View
                class="flex-row items-center rounded-[8px]"
                hoverStyle={{ backgroundColor: chrome.hover }}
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
      </If>
    </View>
  );
}
