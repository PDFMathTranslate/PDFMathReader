import { resource } from 'nsh';
import { type ChatGPTModel, chatGPTModels, errorMessage } from '../../backend';
import { localize } from '../../i18n/localize';
import { chatGPTAccount } from '../chatgpt';
import { Button, Muted, PopUp, Row } from '../controls';
import { preferences, setPreference } from '../preferences';

const words = {
  en: {
    title: 'ChatGPT Subscription',
    model: 'Model',
    loadingModels: 'Loading models…',
    noModels: 'No ChatGPT Subscription models are available.',
    modelUnavailable: 'The selected model is unavailable for this account: {model}',
    clearModel: 'Clear model',
    retry: 'Retry',
  },
  zh: {
    title: 'ChatGPT 订阅',
    model: '模型',
    loadingModels: '正在加载模型…',
    noModels: '没有可用的 ChatGPT 订阅模型。',
    modelUnavailable: '所选模型不适用于此账户：{model}',
    clearModel: '清除模型',
    retry: '重试',
  },
};

const label = localize('settings/sections/ChatGPTModelSection', words.zh, words.en);

/** Electron's `normalizeModels`: each model with a slug, once, named by its display name. */
export function chatGPTModelItems(models: ChatGPTModel[]): { value: string; title: string }[] {
  const items = new Map<string, string>();
  for (const model of Array.isArray(models) ? models : []) {
    const slug = typeof model?.slug === 'string' ? model.slug.trim() : '';
    if (slug && !items.has(slug)) items.set(slug, model.display_name?.trim() || slug);
  }
  return [...items].map(([value, title]) => ({ value, title }));
}

/** Settings › Providers, while a ChatGPT Subscription account is signed in: the model it
 * translates with, from the account's own list. The service can be chosen once one is set. */
export function ChatGPTModelSection() {
  const models = resource(
    () => chatGPTAccount()?.clientId ?? null,
    async () => chatGPTModelItems(await chatGPTModels()),
  );
  const chosen = () => preferences().chatGPTModel;
  const unavailable = () =>
    !models.loading() &&
    !models.error() &&
    chosen() !== '' &&
    !!models() &&
    !models()!.some((model) => model.value === chosen());
  return (
    <If when={chatGPTAccount()}>
      <If
        when={!models.loading() && !models.error() && models()?.length}
        else={
          <>
            <Muted testID="chatgpt-models-status">
              {models.loading()
                ? label().loadingModels
                : models.error()
                  ? errorMessage(models.error())
                  : label().noModels}
            </Muted>
            <If when={models.error()}>
              <Button
                testID="chatgpt-models-retry"
                label={label().retry}
                onPress={() => void models.refetch()}
              />
            </If>
          </>
        }
      >
        <Row label={`${label().title} · ${label().model}`}>
          <PopUp
            testID="setting-chatgpt-model"
            label={label().model}
            items={models() ?? []}
            value={chosen()}
            onChange={(model) => setPreference('chatGPTModel', model)}
          />
        </Row>
      </If>
      <If when={unavailable()}>
        <Muted testID="chatgpt-model-unavailable">
          {label().modelUnavailable.replace('{model}', chosen())}
        </Muted>
        <Button
          testID="chatgpt-model-clear"
          label={label().clearModel}
          onPress={() => setPreference('chatGPTModel', '')}
        />
      </If>
    </If>
  );
}
