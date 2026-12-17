import { computed, effect, resource, untracked } from 'nsh';
import { engineAdvancedOptions, errorMessage, type KernelOption } from '../../backend';
import { activeEngine, engineAvailability } from '../../translation/engines';
import { kernelChoiceTexts, kernelOptionTexts } from '../../translation/kernelOptionStrings';
import { localize } from '../../i18n/localize';
import { Button, Muted, PopUp, Row, Toggle, TextField } from '../controls';
import {
  preferences,
  setKernelOption,
  setPreference,
  type KernelOptionValue,
} from '../preferences';

type PythonKernel = 'pdf_math_fast' | 'pdf_math_precise';

const words = {
  en: {
    title: 'Mode settings',
    loading: 'Loading options…',
    restore: 'Restore defaults',
    promptFile: 'Prompt file',
    systemPrompt: 'System prompt',
    preferGpu: 'Prefer GPU inference',
    preferGpuHint:
      'Prepares GPU dependencies automatically: DirectML on Windows, CoreML on macOS; falls back to the CPU when unavailable.',
    bundled: 'The built-in kernel has no advanced options.',
  },
  zh: {
    title: '模式设定',
    loading: '正在加载选项…',
    restore: '恢复默认设置',
    promptFile: '提示词文件',
    systemPrompt: '系统提示词',
    preferGpu: '优先 GPU 推理',
    preferGpuHint:
      '自动准备 GPU 依赖：Windows 使用 DirectML，macOS 使用 CoreML；不可用时回退到 CPU。',
    bundled: '内置内核没有高级选项。',
  },
};

/** `words` in the interface language. */
const wordsNow = localize('settings/sections/KernelOptionsSection', words.zh, words.en);

const w = (key: keyof (typeof words)['en']) => wordsNow()[key];

/** Options edited elsewhere in Electron (service prompt, Performance's GPU switch); the schema
 * list skips them and Restore Defaults keeps them. */
const PRESERVED = ['prompt', 'custom_system_prompt', 'prefer_gpu'];
const INVALID = Symbol('invalid');

function sameValue(left: unknown, right: unknown, type: KernelOption['type']): boolean {
  if (type === 'number') return Number(left) === Number(right);
  if (type === 'boolean') return Boolean(left) === Boolean(right);
  return String(left ?? '') === String(right ?? '');
}

/** Electron's `normalize`: a value the option accepts, or `INVALID`. */
function normalize(
  option: KernelOption,
  value: unknown,
  emptyToDefault = true,
): KernelOptionValue | typeof INVALID {
  if (option.type === 'boolean') return typeof value === 'boolean' ? value : INVALID;
  if (option.type === 'number') {
    if (value === '' || value === null || value === undefined) {
      if (!emptyToDefault) return INVALID;
      value = option.default;
    }
    const number = Number(value);
    if (
      !Number.isFinite(number) ||
      (option.integer && !Number.isInteger(number)) ||
      (option.min !== undefined && number < option.min) ||
      (option.max !== undefined && number > option.max)
    )
      return INVALID;
    if (option.choices?.length && !option.choices.some((choice) => Number(choice) === number))
      return INVALID;
    return number;
  }
  const text = String(value ?? '');
  if (!text && !emptyToDefault) return INVALID;
  if (option.choices?.length && !option.choices.some((choice) => String(choice) === text))
    return INVALID;
  return text;
}

/** Electron's `normalizeSchema`: well-formed options, once each, without the language and
 * preserved ones. */
export function normalizeKernelSchema(raw: unknown): KernelOption[] {
  const seen = new Set<string>();
  const result: KernelOption[] = [];
  for (const option of Array.isArray(raw) ? (raw as KernelOption[]) : []) {
    if (
      !option ||
      typeof option.id !== 'string' ||
      !option.id ||
      ['lang_in', 'lang_out', ...PRESERVED].includes(option.id) ||
      seen.has(option.id) ||
      !['boolean', 'number', 'string'].includes(option.type)
    )
      continue;
    seen.add(option.id);
    result.push({
      id: option.id,
      label: typeof option.label === 'string' && option.label ? option.label : option.id,
      type: option.type,
      default: option.default,
      help: typeof option.help === 'string' ? option.help : '',
      choices: Array.isArray(option.choices) ? option.choices : undefined,
      integer: option.integer === true,
      min: option.min,
      max: option.max,
    });
  }
  return result;
}

/** Electron's `sanitize`: the preserved values, then each schema option set away from its
 * default to a value it accepts. */
function sanitize(
  options: KernelOption[],
  raw: Record<string, KernelOptionValue>,
): Record<string, KernelOptionValue> {
  const next = Object.fromEntries(Object.entries(raw).filter(([id]) => PRESERVED.includes(id)));
  for (const option of options) {
    if (!Object.prototype.hasOwnProperty.call(raw, option.id)) continue;
    const value = normalize(option, raw[option.id], false);
    if (value === INVALID || value === '' || sameValue(value, option.default, option.type))
      continue;
    next[option.id] = value;
  }
  return next;
}

function sameMap(left: Record<string, unknown>, right: Record<string, unknown>): boolean {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && left[key] === right[key])
  );
}

function optionText(option: KernelOption, field: 'label' | 'help'): string {
  return kernelOptionTexts()[option.id]?.[field] ?? option[field] ?? '';
}

function choiceText(option: KernelOption, choice: string | number): string {
  if (!['primary_font_family', 'backend'].includes(option.id)) return String(choice);
  return kernelChoiceTexts()[String(choice)] ?? String(choice);
}

/** Settings › Advanced › Mode settings: Electron's `AdvancedSettings.vue` for the active Python
 * kernel. The kernel's schema (`/api/engines/:id/advanced`, polled every 500 ms while it is
 * `pending`) gives switches, pop-ups and fields; values equal to the default are not kept, and
 * Restore Defaults clears all but the prompt and GPU options. Also the kernel's prompt field
 * (Electron's service options) and Prefer GPU (Electron's Performance). The built-in kernel has
 * no options. */
export function KernelOptionsSection() {
  const engine = computed<PythonKernel | null>(() => {
    const id = activeEngine();
    return id === 'pdf_math_fast' || id === 'pdf_math_precise' ? id : null;
  });
  const source = computed(() => {
    const id = engine();
    if (!id) return null;
    const availability = engineAvailability();
    const state = availability.engines[id];
    return JSON.stringify({
      id,
      installing: availability.installing === id,
      available: state?.available === true,
      version: state?.version ?? '',
      reason: state?.reason ?? '',
    });
  });
  const schema = resource(source, async (key, { signal }) => {
    const { id, installing, available, reason } = JSON.parse(key) as {
      id: PythonKernel;
      installing: boolean;
      available: boolean;
      reason: string;
    };
    if (installing) return { options: [] as KernelOption[], message: '' };
    if (!available) return { options: [] as KernelOption[], message: reason };
    let result: Awaited<ReturnType<typeof engineAdvancedOptions>>;
    for (;;) {
      result = await engineAdvancedOptions(id, signal);
      if (!result.pending || signal.aborted) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return {
      options: normalizeKernelSchema(result.options),
      message: result.reason ?? '',
      sanitize: !result.reason,
    };
  });
  const values = (): Record<string, KernelOptionValue> => {
    const id = engine();
    return (id && preferences().kernelAdvancedOptions[id]) || {};
  };
  const options = () => schema()?.options ?? [];

  effect(() => {
    const loaded = schema();
    const id = engine();
    if (!loaded?.sanitize || !id) return;
    const current = untracked(values);
    const next = sanitize(loaded.options, current);
    if (!sameMap(current, next))
      untracked(() =>
        setPreference('kernelAdvancedOptions', {
          ...preferences().kernelAdvancedOptions,
          [id]: next,
        }),
      );
  });

  const effective = (option: KernelOption) => {
    const value = values()[option.id];
    return value === undefined || value === '' ? option.default : value;
  };
  const update = (option: KernelOption, value: unknown) => {
    const id = engine();
    if (!id) return;
    const next = normalize(option, value);
    if (next === INVALID) return;
    setKernelOption(
      id,
      option.id,
      next === '' || sameValue(next, option.default, option.type) ? undefined : next,
    );
  };
  const hasOverrides = () =>
    Object.keys(sanitize(options(), values())).some((id) => !PRESERVED.includes(id));
  const reset = () => {
    const id = engine();
    if (!id) return;
    setPreference('kernelAdvancedOptions', {
      ...preferences().kernelAdvancedOptions,
      [id]: Object.fromEntries(Object.entries(values()).filter(([key]) => PRESERVED.includes(key))),
    });
  };
  const prompt = () =>
    engine() === 'pdf_math_fast'
      ? { id: 'prompt', label: w('promptFile') }
      : { id: 'custom_system_prompt', label: w('systemPrompt') };
  const rows = computed(() =>
    options().map((option) => ({ option, key: `${option.id}:${String(effective(option))}` })),
  );

  return (
    <If when={engine()} else={<Muted testID="kernel-options-bundled">{w('bundled')}</Muted>}>
      <TextField
        testID="kernel-option-prompt"
        label={prompt().label}
        value={String(values()[prompt().id] ?? '')}
        onSave={(text) => setKernelOption(engine()!, prompt().id, text.trim() || undefined)}
      />
      <Row label={w('preferGpu')}>
        <Toggle
          testID="kernel-option-prefer-gpu"
          label={w('preferGpu')}
          checked={values().prefer_gpu === true}
          onChange={(checked) => setKernelOption(engine()!, 'prefer_gpu', checked || undefined)}
        />
      </Row>
      <Muted>{w('preferGpuHint')}</Muted>
      <If when={schema.loading() || schema()?.message || schema.error()}>
        <Muted testID="kernel-options-status">
          {schema.loading()
            ? w('loading')
            : schema.error()
              ? errorMessage(schema.error())
              : (schema()?.message ?? '')}
        </Muted>
      </If>
      <Each of={rows()} key={(row) => row.key}>
        {(row) => {
          const option = row().option;
          return (
            <>
              <If
                when={option.type === 'boolean'}
                else={
                  <If
                    when={option.choices?.length}
                    else={
                      <TextField
                        testID={`kernel-option-${option.id}`}
                        label={optionText(option, 'label')}
                        value={String(effective(option) ?? '')}
                        onSave={(text) => update(option, text)}
                      />
                    }
                  >
                    <Row label={optionText(option, 'label')}>
                      <PopUp
                        testID={`kernel-option-${option.id}`}
                        label={optionText(option, 'label')}
                        items={(option.choices ?? []).map((choice) => ({
                          value: String(choice),
                          title: choiceText(option, choice),
                        }))}
                        value={String(effective(option))}
                        onChange={(value) => update(option, value)}
                      />
                    </Row>
                  </If>
                }
              >
                <Row label={optionText(option, 'label')}>
                  <Toggle
                    testID={`kernel-option-${option.id}`}
                    label={optionText(option, 'label')}
                    checked={effective(option) === true}
                    onChange={(checked) => update(option, checked)}
                  />
                </Row>
              </If>
              <If when={optionText(option, 'help')}>
                <Muted>{optionText(option, 'help')}</Muted>
              </If>
            </>
          );
        }}
      </Each>
      <If when={options().length}>
        <Button
          testID="kernel-options-restore"
          label={w('restore')}
          disabled={!hasOverrides()}
          onPress={reset}
        />
      </If>
    </If>
  );
}
