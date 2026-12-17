import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { uiLanguage } from '../../shell/strings';
import { colors } from '../../shell/theme';
import { errorMessage, providerModels } from '../../backend';
import { Button, Muted, palette, PopUp, Row } from '../controls';
import {
  type CustomService,
  customServiceComplete,
  customServiceKeys,
  MAX_CUSTOM_SERVICE_NAME,
  MAX_CUSTOM_SERVICES,
  preferences,
  setCustomServiceKey,
  setPreference,
  useCustomService,
} from '../preferences';

const words = {
  en: {
    heading: 'Custom services',
    hint: 'OpenAI-compatible services of your own. Each kernel uses one through its OpenAI-compatible translator; the API key is kept in the Keychain.',
    add: 'Add service',
    remove: 'Remove',
    use: 'Use',
    inUse: 'In use',
    name: 'Name',
    baseUrl: 'Base URL',
    model: 'Model',
    key: 'API key',
    untitled: 'OpenAI-compatible service',
    empty: 'No custom services yet.',
    loadModels: 'Load models',
    loading: 'Loading models…',
    models: 'Models',
    failed: 'Could not load models: {error}',
    incomplete: 'Enter the base URL, model and API key to use this service.',
  },
  zh: {
    heading: '自定义服务',
    hint: '你自己的 OpenAI 兼容服务。各内核通过其 OpenAI 兼容翻译器使用；API 密钥保存在钥匙串中。',
    add: '添加服务',
    remove: '移除',
    use: '使用',
    inUse: '使用中',
    name: '名称',
    baseUrl: 'Base URL',
    model: '模型',
    key: 'API 密钥',
    untitled: 'OpenAI 兼容服务',
    empty: '还没有自定义服务。',
    loadModels: '加载模型',
    loading: '正在加载模型…',
    models: '模型列表',
    failed: '无法加载模型：{error}',
    incomplete: '填写 Base URL、模型和 API 密钥后即可使用此服务。',
  },
};

const w = () => words[uiLanguage()];

function update(id: string, change: Partial<CustomService>): void {
  setPreference(
    'customServices',
    preferences().customServices.map((entry) =>
      entry.id === id ? { ...entry, ...change } : entry,
    ),
  );
}

/** Electron's `addCustomService` name: the default, numbered past the names in use. */
function newName(): string {
  const names = new Set(preferences().customServices.map((entry) => entry.name));
  const base = w().untitled;
  let name = base;
  for (let index = 2; names.has(name); index++) name = `${base} ${index}`;
  return name;
}

/** Electron's `updateCustomName`: one line of at most 80 characters. */
function cleanName(value: string): string {
  return value.replace(/[\r\n\0]/g, ' ').slice(0, MAX_CUSTOM_SERVICE_NAME);
}

/** The custom service's models (`/api/providers/models` with its base URL and key), as Electron's
 * `useProviderModels` lists them for a `custom-` service; choosing one sets its model. */
function ModelLoader(props: { entry: () => CustomService; index: () => number }) {
  const models = signal<string[]>([]);
  const loading = signal(false);
  const error = signal('');
  const key = () => customServiceKeys()[props.entry().id] ?? '';
  const load = () => {
    if (loading()) return;
    loading.set(true);
    error.set('');
    providerModels(props.entry().baseUrl.trim(), key().trim()).then(
      (list) => {
        models.set(list);
        loading.set(false);
      },
      (reason: unknown) => {
        error.set(w().failed.replace('{error}', errorMessage(reason)));
        loading.set(false);
      },
    );
  };
  return (
    <View style={{ gap: 4 }}>
      <View class="flex-row items-center justify-end" style={{ gap: 6 }}>
        <If when={models().length}>
          <PopUp
            testID={`custom-service-${props.index()}-models`}
            label={w().models}
            width={220}
            searchable
            items={[
              ...(models().includes(props.entry().model) || !props.entry().model
                ? []
                : [{ value: props.entry().model, title: props.entry().model }]),
              ...models().map((model) => ({ value: model, title: model })),
            ]}
            value={props.entry().model}
            onChange={(model) => update(props.entry().id, { model })}
          />
        </If>
        <Button
          testID={`custom-service-${props.index()}-load-models`}
          label={loading() ? w().loading : w().loadModels}
          disabled={loading() || !props.entry().baseUrl.trim() || !key().trim()}
          onPress={load}
        />
      </View>
      <If when={error()}>
        <Text style={{ fontSize: 11, color: '#d70015' }}>{error()}</Text>
      </If>
    </View>
  );
}

function newId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `custom-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function Field(props: {
  testID: string;
  label: string;
  value: string;
  masked?: boolean;
  placeholder?: string;
  onSave: (value: string) => void;
}) {
  const draft = signal(props.value);
  const commit = () => draft() !== props.value && props.onSave(draft());
  return (
    <View class="flex-row items-center" style={{ gap: 8 }}>
      <Text style={{ width: 80, fontSize: 12, color: colors.secondary }}>{props.label}</Text>
      <Input
        testID={props.testID}
        value={draft()}
        masked={props.masked}
        placeholder={props.placeholder}
        accessibilityLabel={props.label}
        onChange={(event) => draft.set(event.value)}
        onBlur={commit}
        onSubmit={commit}
        style={{
          flex: 1,
          height: 24,
          paddingHorizontal: 6,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: palette().border,
          backgroundColor: palette().control,
          fontSize: 12,
          color: colors.text,
        }}
      />
    </View>
  );
}

/** Settings › Providers › Custom services: Electron's custom translation services (at most 32).
 * Each is an OpenAI-compatible endpoint with a name, base URL, model and API key, all needed
 * before Use; requests carry its own id, which the backend runs on each kernel's
 * OpenAI-compatible translator. Load models lists the endpoint's models; Remove deletes it and
 * its key, and a removed service in use gives way to Automatic. */
export function CustomServicesSection() {
  const inUse = (id: string) =>
    preferences().service === 'openai' && preferences().customService === id;
  return (
    <View style={{ gap: 10 }}>
      <Row label={w().heading}>
        <Button
          testID="custom-service-add"
          label={w().add}
          disabled={preferences().customServices.length >= MAX_CUSTOM_SERVICES}
          onPress={() =>
            setPreference('customServices', [
              ...preferences().customServices,
              { id: newId(), name: newName(), baseUrl: '', model: '' },
            ])
          }
        />
      </Row>
      <Muted>{w().hint}</Muted>
      <If when={!preferences().customServices.length}>
        <Muted>{w().empty}</Muted>
      </If>
      <Each of={preferences().customServices} key={(entry) => entry.id}>
        {(entry, index) => (
          <View
            testID={`custom-service-${index()}`}
            style={{
              gap: 6,
              padding: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: inUse(entry().id) ? colors.accent : palette().border,
              backgroundColor: palette().card,
            }}
          >
            <Field
              testID={`custom-service-${index()}-name`}
              label={w().name}
              value={entry().name}
              onSave={(name) => update(entry().id, { name: cleanName(name) })}
            />
            <Field
              testID={`custom-service-${index()}-base-url`}
              label={w().baseUrl}
              value={entry().baseUrl}
              placeholder="https://api.example.com/v1"
              onSave={(baseUrl) => update(entry().id, { baseUrl: baseUrl.trim() })}
            />
            <Field
              testID={`custom-service-${index()}-model`}
              label={w().model}
              value={entry().model}
              onSave={(model) => update(entry().id, { model: model.trim() })}
            />
            <Field
              testID={`custom-service-${index()}-key`}
              label={w().key}
              masked
              value={customServiceKeys()[entry().id] ?? ''}
              onSave={(key) => setCustomServiceKey(entry().id, key)}
            />
            <ModelLoader entry={entry} index={index} />
            <If
              when={
                !customServiceComplete(entry(), customServiceKeys()[entry().id] ?? '') &&
                !inUse(entry().id)
              }
            >
              <Muted>{w().incomplete}</Muted>
            </If>
            <View class="flex-row justify-end" style={{ gap: 6 }}>
              <Button
                testID={`custom-service-${index()}-remove`}
                label={w().remove}
                onPress={() => {
                  const id = entry().id;
                  if (inUse(id)) setPreference('service', 'auto');
                  setCustomServiceKey(id, '');
                  setPreference(
                    'customServices',
                    preferences().customServices.filter((item) => item.id !== id),
                  );
                }}
              />
              <Button
                testID={`custom-service-${index()}-use`}
                label={inUse(entry().id) ? w().inUse : w().use}
                disabled={
                  inUse(entry().id) ||
                  !customServiceComplete(entry(), customServiceKeys()[entry().id] ?? '')
                }
                onPress={() => useCustomService(entry().id)}
              />
            </View>
          </View>
        )}
      </Each>
    </View>
  );
}
