import { mount, Scroll, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { startBackend } from '../src/backend';
import { CustomServicesSection } from '../src/settings/sections/CustomServicesSection';
import { customServiceKeys, preferences, translationProfile } from '../src/settings/preferences';

void startBackend();

/** Settings › Providers › Custom services alone, with a line telling the stored services, the
 * service in use and the selection requests carry. Entry of `compare-custom.test.tsx`. */
mount(() => (
  <Window id="main" title="Custom services" defaultSize={{ width: 700, height: 900 }}>
    {() => (
      <Scroll class="flex-1" contentClass="p-4 gap-3">
        <Text testID="state">
          {`services:${JSON.stringify(preferences().customServices.map((entry) => [entry.name, entry.model]))} keys:${Object.values(customServiceKeys()).filter(Boolean).length} use:${preferences().service}/${preferences().customService ? 'custom' : ''} selection:${translationProfile().translationService.id.replace(/^custom-\w+$/, 'custom')}`}
        </Text>
        <View>
          <CustomServicesSection />
        </View>
      </Scroll>
    )}
  </Window>
));
