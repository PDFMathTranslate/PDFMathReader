import { mount, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { ProviderBrowser } from '../src/settings/sections/ProviderBrowser';
import { preferences } from '../src/settings/preferences';

/** The settings window's Providers page alone. Entry of `provider-browser.test.tsx`. */
mount(() => (
  <Window id="main" title="Providers" defaultSize={{ width: 747, height: 780 }}>
    {() => (
      <View class="flex-1">
        <Text testID="state">
          {`${preferences().service} ${preferences().customServices.length}`}
        </Text>
        <ProviderBrowser
          label={(service) => service}
          openAI={() => <Text testID="openai">fields</Text>}
        />
      </View>
    )}
  </Window>
));
