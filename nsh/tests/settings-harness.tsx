import { effect, mount, Text, View } from 'nsh';
import { Menu, Window } from 'nsh/desktop';
import { startBackend } from '../src/backend';
import { loadTargetLanguage } from '../src/languages';
import type { PageGeometry } from '../src/reader/types';
import { settingsOpen } from '../src/session';
import { SettingsPanel, SettingsWindow } from '../src/settings/SettingsPanel';
import { setCurrentPage } from '../src/translation/scheduler';
import { TranslationLayer } from '../src/translation/TranslationLayer';

/** One page with the translation layer, a button standing in for the
 * toolbar's gear, the ⌘, menu item and the settings panel. Entry of
 * `settings.test.tsx`. */
const PAGE: PageGeometry = {
  docId: 'doc0123456789abc',
  index: 0,
  widthPt: 612,
  heightPt: 792,
  scale: 0.5,
};

function Harness() {
  effect(() =>
    Menu.setApplicationMenu([
      {
        label: 'File',
        submenu: [
          {
            label: 'Settings…',
            shortcut: 'mod+,',
            onSelect: () => settingsOpen.update((open) => !open),
          },
        ],
      },
    ]),
  );
  return (
    <View class="flex-1">
      <View
        testID="gear"
        role="button"
        onPress={() => settingsOpen.update((open) => !open)}
        class="px-2 py-1"
      >
        <Text>gear</Text>
      </View>
      <View testID="page-1" style={{ width: 306, height: 396 }}>
        <TranslationLayer page={() => PAGE} />
      </View>
      <If when={settingsOpen()}>
        <SettingsPanel />
      </If>
    </View>
  );
}

setCurrentPage(0);
void loadTargetLanguage();
void startBackend();
mount(() => (
  <>
    <Window id="main" title="Settings" defaultSize={{ width: 1280, height: 860 }}>
      {Harness}
    </Window>
    <SettingsWindow />
  </>
));
