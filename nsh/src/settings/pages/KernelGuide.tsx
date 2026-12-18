import { openUrl, signal, Text, View } from 'nsh';
import type { EngineId } from '../../backend';
import { localize } from '../../i18n/localize';
import { engineAvailability, installEngine, refreshEngines } from '../../translation/engines';
import { accentAlpha, colors } from '../../shell/theme';
import { palette } from '../controls';
import { type Engine, preferences } from '../preferences';
import { st } from '../strings';

const words = {
  en: {
    title: 'Installation guide',
    intro: 'No commands needed. Check your environment and install missing components.',
    steps: ['Check environment', 'Prepare uv', 'Install selected kernel', 'Verify the kernel'],
    descriptions: [
      'Detect existing installations.',
      'uv downloads Python and dependencies. Existing installations are reused.',
      'Downloads may take several minutes. Keep the app open.',
      'Configure a translation service, then open a PDF.',
    ],
    start: 'Start installation',
    retry: 'Retry this step',
    running: 'Working…',
    pending: 'Pending',
    working: 'In progress',
    complete: 'Complete',
    failed: 'Failed',
    help: 'uv installation help',
    network:
      'Check your connection, disk space and write permissions, then retry. Completed installations are reused.',
  },
  zh: {
    title: '安装引导',
    intro: '无需输入命令。按下开始，我们会检测环境并安装缺少的组件。',
    steps: ['检测运行环境', '准备 uv 安装工具', '安装所选翻译内核', '验证内核可以启动'],
    descriptions: [
      '检查本机已有的安装。',
      'uv 用来下载 Python 和内核依赖；已有安装会自动跳过。',
      '首次安装需要联网下载，可能需要几分钟，请保持应用打开。',
      '完成后可在翻译服务中配置服务，再打开 PDF 阅读。',
    ],
    start: '开始安装',
    retry: '重试当前步骤',
    running: '正在处理，请稍候…',
    pending: '待处理',
    working: '进行中',
    complete: '已完成',
    failed: '失败',
    help: '查看 uv 安装帮助',
    network: '请检查网络连接、磁盘空间和目录写入权限后重试。已完成的步骤不会重复安装。',
  },
};

const w = localize('settings/pages/KernelGuide', words.zh, words.en);

const ENGINE_NAMES = {
  pdf_inspector: 'ultraFast',
  pdf_math_fast: 'fast',
  pdf_math_precise: 'precise',
} as const;

/** The chosen kernel's `.kernel-traffic-light`: green when it runs, amber while something
 * installs, red when it is installed but broken, grey when it is missing. */
function lightColor(engine: Engine): string {
  const state = engineAvailability();
  if (state.installing) return '#e5a000';
  const report = state.engines[engine];
  if (engine === 'pdf_inspector' || report?.available) return '#30a46c';
  return report?.installed ? '#e5484d' : '#a5a5a5';
}

/** Electron's `uvVersionLabel`: "uv 0.9.1 (ab12)", or "uv —" while there is none. */
export function uvVersionLabel(version: string | null | undefined): string {
  if (!version) return 'uv —';
  const match = version.match(/^(uv\s+\S+)\s+\(([0-9a-f]+)\b/i);
  return match ? `${match[1]} (${match[2].slice(-4)})` : version.split(' (')[0];
}

/** Electron's `.kernel-status-line` under the mode tiles: the chosen kernel's light, name and
 * version, with uv's version at the right. */
export function KernelStatusLine() {
  const engine = () => preferences().engine;
  const text = { fontSize: 13, color: colors.secondary } as const;
  return (
    <View
      testID="kernel-status-line"
      role="status"
      class="flex-row items-center"
      tooltip={engineAvailability().engines[engine()]?.reason ?? undefined}
      style={{ gap: 8, minHeight: 20 }}
    >
      <View
        testID="kernel-light"
        style={{
          width: 8,
          height: 8,
          borderRadius: 4,
          borderCurve: 'continuous',
          backgroundColor: lightColor(engine()),
        }}
      />
      <Text style={text}>{st(ENGINE_NAMES[engine()])}</Text>
      <Text testID="kernel-version" style={text}>
        {engineAvailability().engines[engine()]?.version ?? '—'}
      </Text>
      <Text
        testID="kernel-uv"
        class="truncate"
        style={{ ...text, marginLeft: 'auto', flexShrink: 1 }}
      >
        {uvVersionLabel(engineAvailability().uv?.version)}
      </Text>
    </View>
  );
}

export type StepState = 'pending' | 'working' | 'complete' | 'failed';

const DANGER = '#d92d20';
const SUCCESS = '#248a3d';

/** Electron's `KernelInstallGuide.vue`, shown while Fast or Precise is chosen and not ready: the
 * four steps of an installation with their states, the failure, and the button that runs it. */
export function KernelInstallGuide() {
  const failure = signal<{ engine: EngineId; step: number; message: string } | null>(null);
  const engine = () => preferences().engine;
  const ready = () =>
    engine() === 'pdf_inspector' || engineAvailability().engines[engine()]?.available === true;
  const busy = () => engineAvailability().installing !== null;
  /** The last run's failure, or the failed check of a backend that did not answer. */
  const failed = () => {
    const own = failure();
    if (own && own.engine === engine()) return own;
    const { checked, error } = engineAvailability();
    return !checked && error ? { engine: engine(), step: 0, message: error } : null;
  };
  const steps = (): StepState[] => {
    const { checked, uv, engines, installing } = engineAvailability();
    const installed = engines[engine()]?.available === true;
    const states: StepState[] = [
      checked ? 'complete' : 'working',
      installing === 'uv' ? 'working' : uv?.available ? 'complete' : 'pending',
      installing === engine() ? 'working' : installed ? 'complete' : 'pending',
      installed ? 'complete' : 'pending',
    ];
    const at = failed();
    if (at && !busy()) states[at.step] = 'failed';
    return states;
  };
  const start = () => {
    const chosen = engine();
    if (chosen === 'pdf_inspector' || busy()) return;
    const unchecked = !engineAvailability().checked;
    failure.set(null);
    if (unchecked) {
      void refreshEngines();
      return;
    }
    installEngine(chosen).catch((error: unknown) =>
      failure.set({
        engine: chosen,
        step: engineAvailability().uv?.available ? 2 : 1,
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  };
  return (
    <If when={!ready() || busy()}>
      <InstallGuidePanel steps={steps()} failed={failed()} busy={busy()} onStart={start} />
    </If>
  );
}

/** The guide's panel: the four steps in `steps`, the failure of step `failed.step` with the
 * network hint (and uv's help link for the first two steps), and the button that starts or
 * retries the installation. The live guide and Developer options' simulated one both draw it. */
export function InstallGuidePanel(props: {
  steps: StepState[];
  failed: { step: number; message: string } | null;
  busy: boolean;
  onStart: () => void;
  testID?: string;
}) {
  const busy = () => props.busy;
  const failed = () => props.failed;
  const steps = () => props.steps;
  const start = () => props.onStart();
  const stateColor = (state: StepState, rest: string) =>
    state === 'working'
      ? colors.accent
      : state === 'failed'
        ? DANGER
        : state === 'complete'
          ? SUCCESS
          : rest;
  return (
    <View
      testID={props.testID ?? 'kernel-install-guide'}
      role="group"
      accessibilityLabel={w().title}
      style={{
        padding: 20,
        borderRadius: 12,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: palette().divider,
        backgroundColor: palette().control,
      }}
    >
      <Text style={{ fontSize: 15, fontWeight: '600', color: colors.text }}>{w().title}</Text>
      <Text style={{ marginTop: 11, fontSize: 12, lineHeight: 18, color: colors.secondary }}>
        {w().intro}
      </Text>
      <View style={{ marginVertical: 18 }}>
        {[0, 1, 2, 3].map((index) => {
          const state = () => steps()[index];
          return (
            <View
              testID={`kernel-step-${index}`}
              class="flex-row items-start"
              style={{
                gap: 12,
                paddingVertical: 14,
                borderTopWidth: index ? 1 : 0,
                borderTopColor: palette().divider,
              }}
            >
              <View
                class="items-center justify-center"
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  borderCurve: 'continuous',
                  backgroundColor:
                    state() === 'working'
                      ? accentAlpha(0.12)
                      : state() === 'failed'
                        ? 'rgba(217,45,32,0.1)'
                        : state() === 'complete'
                          ? 'rgba(36,138,61,0.1)'
                          : palette().hover,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '600',
                    color: stateColor(state(), colors.secondary),
                  }}
                >
                  {state() === 'complete' ? '✓' : String(index + 1)}
                </Text>
              </View>
              <View class="flex-1" style={{ gap: 5 }}>
                <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>
                  {w().steps[index]}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>
                  {w().descriptions[index]}
                </Text>
              </View>
              <Text
                style={{
                  paddingTop: 2,
                  fontSize: 11,
                  color:
                    state() === 'complete' ? colors.tertiary : stateColor(state(), colors.tertiary),
                }}
              >
                {w()[state()]}
              </Text>
            </View>
          );
        })}
      </View>
      <If when={busy() ? null : failed()}>
        {(error) => (
          <View
            testID="kernel-install-error"
            role="alert"
            style={{
              gap: 5,
              paddingVertical: 12,
              paddingHorizontal: 14,
              marginBottom: 16,
              borderRadius: 8,
              borderCurve: 'continuous',
              backgroundColor: 'rgba(217,45,32,0.1)',
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 18, color: DANGER }}>{error().message}</Text>
            <Text style={{ fontSize: 12, lineHeight: 18, color: colors.secondary }}>
              {w().network}
            </Text>
            <If when={error().step <= 1}>
              <Text
                role="link"
                onPress={() =>
                  void openUrl('https://docs.astral.sh/uv/getting-started/installation/').catch(
                    () => undefined,
                  )
                }
                style={{ fontSize: 12, color: colors.accent }}
              >
                {`${w().help} ↗`}
              </Text>
            </If>
          </View>
        )}
      </If>
      <View
        role="button"
        testID="kernel-install-start"
        accessibilityState={{ disabled: busy() }}
        disabled={busy()}
        onPress={start}
        class="items-center justify-center self-start"
        style={{
          height: 32,
          paddingHorizontal: 16,
          borderRadius: 7,
          borderCurve: 'continuous',
          backgroundColor: colors.accent,
          opacity: busy() ? 0.45 : 1,
        }}
      >
        <Text style={{ fontSize: 13, fontWeight: '500', color: '#ffffff' }}>
          {busy() ? w().running : failed() ? w().retry : w().start}
        </Text>
      </View>
    </View>
  );
}
