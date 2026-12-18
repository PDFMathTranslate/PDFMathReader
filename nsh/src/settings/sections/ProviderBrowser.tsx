import { Image, type JSX, openUrl, Scroll, signal, Text, View } from 'nsh';
import apple from '../../../assets/symbols/provider-apple.svg';
import openai from '../../../assets/symbols/provider-openai.svg';
import siliconflow from '../../../assets/symbols/provider-siliconflow.svg';
import { localize } from '../../i18n/localize';
import { accentAlpha, colors } from '../../shell/theme';
import { chatGPTAccount, serviceSelectable } from '../chatgpt';
import { Muted, palette } from '../controls';
import {
  customServiceComplete,
  customServiceKeys,
  MAX_CUSTOM_SERVICES,
  preferences,
  selectedServiceId,
  type Service,
  setPreference,
  useCustomService,
} from '../preferences';
import { ChatGPTModelSection } from './ChatGPTModelSection';
import { ChatGPTSubscriptionSection } from './ChatGPTSubscriptionSection';
import { addCustomService, CustomServiceCard } from './CustomServicesSection';

const words = {
  en: {
    configured: 'Configured',
    unconfigured: 'Not configured',
    use: 'Use provider',
    ready: 'This service is ready to use without configuration.',
    thanks:
      'Thank you to SiliconFlow for providing this free translation service. No API key is required.',
    add: 'Add OpenAI-compatible service',
  },
  zh: {
    configured: '已配置',
    unconfigured: '未配置',
    use: '使用此提供商',
    ready: '该服务无须配置即可使用。',
    thanks: '感谢硅基流动提供免费翻译服务。无需配置 API 密钥。',
    add: '添加 OpenAI 兼容服务',
  },
};

const w = localize('settings/sections/ProviderBrowser', words.zh, words.en);

/** Electron's catalog order. */
const ORDER: Service[] = [
  'auto',
  'siliconflow-free',
  'apple-local',
  'chatgpt-subscription',
  'openai',
];

const ICONS: Record<Service, typeof openai> = {
  auto: siliconflow,
  'siliconflow-free': siliconflow,
  'apple-local': apple,
  'chatgpt-subscription': openai,
  openai,
};

interface Provider {
  id: string;
  service: Service;
  custom: boolean;
  label: string;
  configured: boolean;
  usable: boolean;
}

/** The provider looked at, `null` for the one in use (Electron's `browseId`). */
const browsed = signal<string | null>(null);

/** The id of the provider the current kernel uses. */
const activeId = () => selectedServiceId(preferences());

/** The built-in services, then the custom ones, each with whether it is ready to use (Electron's
 * `isProviderConfigured`). */
function providers(label: (service: Service) => string): Provider[] {
  const builtIn = ORDER.map((service) => ({
    id: service,
    service,
    custom: false,
    label: label(service),
    configured:
      service === 'openai'
        ? preferences().openai.key.trim() !== ''
        : service !== 'chatgpt-subscription' || chatGPTAccount() !== null,
    usable: serviceSelectable(service),
  }));
  const custom = preferences().customServices.map((entry) => {
    const complete = customServiceComplete(entry, customServiceKeys()[entry.id] ?? '');
    return {
      id: entry.id,
      service: 'openai' as const,
      custom: true,
      label: entry.name,
      configured: complete,
      usable: complete,
    };
  });
  return [...builtIn, ...custom];
}

/** A provider of the list, as Electron's `.provider-list-item`: its icon and name, the accent
 * tint while looked at, a dot while in use. */
function ProviderRow(props: { provider: () => Provider; shown: () => string }) {
  const looked = () => props.shown() === props.provider().id;
  return (
    <View
      role="radio"
      testID={`provider-${props.provider().id}`}
      accessibilityLabel={props.provider().label}
      accessibilityState={{ checked: looked() }}
      onPress={() => browsed.set(props.provider().id)}
      class="flex-row items-center"
      hoverStyle={looked() ? undefined : { backgroundColor: palette().hover }}
      style={{
        height: 36,
        paddingLeft: 7,
        paddingRight: 8,
        gap: 8,
        borderRadius: 5,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: looked()
          ? accentAlpha(0.3)
          : activeId() === props.provider().id
            ? palette().border
            : 'transparent',
        backgroundColor: looked() ? accentAlpha(0.12) : 'transparent',
      }}
    >
      <Image
        src={ICONS[props.provider().service]}
        style={{ width: 22, height: 22, tintColor: colors.secondary }}
      />
      <Text
        class="truncate"
        style={{
          fontSize: 13,
          flexShrink: 1,
          color: looked() ? colors.text : colors.secondary,
        }}
      >
        {props.provider().label}
      </Text>
      <If when={activeId() === props.provider().id}>
        <View
          testID="provider-active"
          class="items-center justify-center"
          style={{
            width: 12,
            height: 12,
            marginLeft: 'auto',
            borderRadius: 3,
            borderCurve: 'continuous',
            backgroundColor: accentAlpha(0.12),
          }}
        >
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 1.5,
              borderCurve: 'continuous',
              backgroundColor: colors.accent,
            }}
          />
        </View>
      </If>
    </View>
  );
}

/** Settings › Providers in the settings window, Electron's `ProviderSettings.vue`: the providers
 * on the left, those ready to use over the others, with Add under them; the one looked at on the
 * right, with Use provider while another is in use. */
export function ProviderBrowser(props: {
  label: (service: Service) => string;
  openAI: () => JSX.Element;
}) {
  browsed.set(null);
  const all = () => providers(props.label);
  const shown = () => all().find((provider) => provider.id === browsed())?.id ?? activeId();
  const current = () => all().find((provider) => provider.id === shown())!;
  const use = () => {
    const provider = current();
    if (provider.custom) useCustomService(provider.id);
    else setPreference('service', provider.service);
  };
  const group = (configured: boolean) => {
    const members = () => all().filter((provider) => provider.configured === configured);
    return (
      <View
        testID={configured ? 'providers-configured' : 'providers-unconfigured'}
        style={
          configured
            ? {}
            : {
                marginTop: 17,
                paddingTop: 12,
                borderTopWidth: 1,
                borderTopColor: palette().divider,
              }
        }
      >
        <View
          class="flex-row justify-between"
          style={{ marginHorizontal: 6, marginBottom: 9, gap: 8 }}
        >
          <Text
            role="header"
            style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: colors.secondary }}
          >
            {configured ? w().configured : w().unconfigured}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 16, color: colors.secondary }}>
            {String(members().length)}
          </Text>
        </View>
        <Each of={members()} key={(provider) => provider.id}>
          {(provider) => <ProviderRow provider={provider} shown={shown} />}
        </Each>
      </View>
    );
  };
  return (
    <View testID="provider-browser" class="flex-1 flex-row">
      <View
        style={{
          minWidth: 272,
          maxWidth: '50%',
          paddingTop: 20,
          paddingBottom: 18,
          paddingHorizontal: 14,
          gap: 9,
          borderRightWidth: 1,
          borderRightColor: palette().divider,
        }}
      >
        <Scroll class="flex-1">
          {group(true)}
          {group(false)}
        </Scroll>
        <View
          role="button"
          testID="provider-add-custom"
          accessibilityLabel={w().add}
          disabled={preferences().customServices.length >= MAX_CUSTOM_SERVICES}
          onPress={() => browsed.set(addCustomService())}
          class="items-center justify-center"
          hoverStyle={{ backgroundColor: palette().hover }}
          style={{
            height: 20,
            paddingHorizontal: 10,
            borderRadius: 5,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: palette().border,
            backgroundColor: palette().control,
            opacity: preferences().customServices.length >= MAX_CUSTOM_SERVICES ? 0.45 : 1,
          }}
        >
          <Text class="truncate" style={{ fontSize: 12, color: colors.text }}>
            {`+ ${w().add}`}
          </Text>
        </View>
      </View>
      <View testID="provider-detail" class="flex-1">
        <Scroll
          class="flex-1"
          contentStyle={{ paddingTop: 18, paddingHorizontal: 20, paddingBottom: 22, gap: 13 }}
        >
          <If when={['auto', 'siliconflow-free', 'apple-local'].includes(shown())}>
            <Muted testID="provider-ready">{w().ready}</Muted>
          </If>
          <If when={shown() === 'siliconflow-free'}>
            <Muted>{w().thanks}</Muted>
            <Text
              role="link"
              onPress={() => void openUrl('https://siliconflow.cn/').catch(() => undefined)}
              style={{ fontSize: 13, color: colors.accent }}
            >
              SiliconFlow ↗
            </Text>
          </If>
          <If when={shown() === 'chatgpt-subscription'}>
            <ChatGPTSubscriptionSection />
            <ChatGPTModelSection />
          </If>
          <If when={shown() === 'openai'}>{props.openAI()}</If>
          <Each
            of={preferences().customServices.filter((entry) => entry.id === shown())}
            key={(entry) => entry.id}
          >
            {(entry) => (
              <CustomServiceCard
                entry={entry}
                index={() =>
                  preferences().customServices.findIndex((other) => other.id === entry().id)
                }
              />
            )}
          </Each>
        </Scroll>
        <If when={shown() !== activeId() && !current().custom}>
          <View class="flex-row justify-end" style={{ paddingHorizontal: 24, paddingBottom: 22 }}>
            <View
              role="button"
              testID="provider-use"
              accessibilityLabel={w().use}
              accessibilityState={{ disabled: !current().usable }}
              disabled={!current().usable}
              onPress={use}
              class="items-center justify-center"
              style={{
                height: 28,
                paddingHorizontal: 12,
                borderRadius: 6,
                borderCurve: 'continuous',
                backgroundColor: colors.accent,
                opacity: current().usable ? 1 : 0.45,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '500', color: '#ffffff' }}>{w().use}</Text>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
