import { mount, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { startBackend } from '../src/backend';
import { DeveloperWindow } from '../src/developer/DeveloperWindow';
import { settingsOpen } from '../src/session';
import {
  liquidGlass,
  loadSavedPreferences,
  transparencyReduced,
} from '../src/settings/preferences';
import { SettingsWindow } from '../src/settings/SettingsPanel';
import { fills } from '../src/shell/theme';
import { startDisplay } from '../src/aids/display';
import { KernelToolbarItems } from '../src/translation/KernelToolbarItems';
import '../src/translation/scheduler';

/** The settings window, the developer console window, the toolbar's kernel group and the
 * window's transparency state. Entry of `developer.test.tsx`. */
function Harness() {
  return (
    <View class="flex-1">
      <View testID="gear" role="button" onPress={() => settingsOpen.set(true)}>
        <Text>gear</Text>
      </View>
      <KernelToolbarItems />
      <Text testID="transparency">
        {`reduced=${transparencyReduced()} glass=${liquidGlass()} sidebar=${fills.sidebar}`}
      </Text>
    </View>
  );
}

void loadSavedPreferences();
startDisplay();
void startBackend();
mount(() => (
  <>
    <Window id="main" title="Developer" defaultSize={{ width: 1000, height: 700 }}>
      {Harness}
    </Window>
    <SettingsWindow />
    <DeveloperWindow />
  </>
));
