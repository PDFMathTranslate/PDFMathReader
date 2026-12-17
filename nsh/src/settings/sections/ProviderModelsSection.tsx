import { computed, resource } from 'nsh';
import { backendState, errorMessage, providerModels } from '../../backend';
import { localize } from '../../i18n/localize';
import { Muted, PopUp, Row } from '../controls';
import { preferences, setOpenAI } from '../preferences';
import { serviceHistory } from '../../translation/state';

const words = {
  en: {
    models: 'Available models',
    loading: 'Loading models…',
    failed: 'Could not load models: {error}',
    current: '{model} (current)',
    lastOk: 'Last request succeeded at {time}.',
    lastError: 'Last request failed at {time}: {error}',
  },
  zh: {
    models: '可用模型',
    loading: '正在加载模型…',
    failed: '无法加载模型：{error}',
    current: '{model}（当前）',
    lastOk: '上次请求于 {time} 成功。',
    lastError: '上次请求于 {time} 失败：{error}',
  },
};

/** `words` in the interface language. */
const wordsNow = localize('settings/sections/ProviderModelsSection', words.zh, words.en);

function w(key: keyof (typeof words)['en'], values: Record<string, string> = {}): string {
  return wordsNow()[key].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

/** Settings › Providers, under the OpenAI-compatible fields: Electron's `useProviderModels`.
 * With a key, the service's `/models` (through the backend's `/api/providers/models`) fills a
 * pop-up that sets the model; it loads again when the key or the base URL changes. Below it,
 * the service's last outcome (Electron's service history). */
export function ProviderModelsSection() {
  const request = computed(() => {
    const prefs = preferences();
    if (prefs.service !== 'openai' || backendState().status !== 'ready') return null;
    const apiKey = prefs.openai.key.trim();
    if (!apiKey) return null;
    return { baseUrl: prefs.openai.baseUrl.trim() || 'https://api.openai.com/v1', apiKey };
  });
  const models = resource(request, (value) => providerModels(value.baseUrl, value.apiKey));
  const items = computed(() => {
    const current = preferences().openai.model.trim();
    const list = models() ?? [];
    return [
      ...(current && !list.includes(current)
        ? [{ value: current, title: w('current', { model: current }) }]
        : []),
      ...list.map((model) => ({ value: model, title: model })),
    ];
  });
  const outcome = () => {
    const service = preferences().service;
    return serviceHistory()[service === 'auto' ? 'siliconflow-free' : service];
  };
  return (
    <>
      <If when={request()}>
        <If
          when={!models.loading() && !models.error() && items().length}
          else={
            <Muted testID="provider-models-status">
              {models.loading()
                ? w('loading')
                : models.error()
                  ? w('failed', { error: errorMessage(models.error()) })
                  : ''}
            </Muted>
          }
        >
          <Row label={w('models')}>
            <PopUp
              testID="setting-openai-models"
              label={w('models')}
              items={items()}
              value={preferences().openai.model.trim()}
              searchable
              onChange={(model) => setOpenAI('model', model)}
            />
          </Row>
        </If>
      </If>
      <If when={outcome()}>
        {(last) => (
          <Muted testID="provider-last-outcome">
            {last().status === 'success'
              ? w('lastOk', { time: new Date(last().updatedAt).toLocaleTimeString() })
              : w('lastError', {
                  time: new Date(last().updatedAt).toLocaleTimeString(),
                  error: last().message ?? '',
                })}
          </Muted>
        )}
      </If>
    </>
  );
}
