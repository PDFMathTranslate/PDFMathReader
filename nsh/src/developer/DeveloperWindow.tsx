import { Clipboard, colorScheme, effect, type JSX, Scroll, signal, Text, View } from 'nsh';
import { isAvailable, Window } from 'nsh/desktop';
import { Input } from 'nsh/base';
import { uiDirection } from '../i18n/languages';
import { PopUp, Toggle } from '../settings/controls';
import {
  closeDeveloper,
  type CommandRow,
  DEVELOPER_WINDOW,
  developerError,
  developerOpen,
  developerPaused,
  developerRefreshing,
  developerSample,
  developerSummary,
  diagnosticsText,
  EMPTY,
  type EventRow,
  formatBytes,
  formatCpu,
  formatTime,
  type ProcessRow,
  refreshDeveloper,
  stateKey,
  type TaskRow,
  toggleDeveloperPaused,
} from './state';
import { dt } from './strings';

/** Electron's developer console colours (`--dev-*` in `DeveloperWindow.vue`), light and dark. */
const tone = () =>
  colorScheme() === 'dark'
    ? {
        bg: '#202022',
        panel: '#2c2c2e',
        border: 'rgba(220,231,250,0.11)',
        rowBorder: 'rgba(220,231,250,0.05)',
        text: '#e8edf6',
        muted: '#9ea9bb',
        accent: '#83aaf8',
        live: '#84c99e',
        pill: '#25385e',
        pillText: '#aec7ff',
        brand: ['#243557', '#1d2942'],
        brandBar: '#83aaf8',
        soft: 'rgba(158,169,187,0.1)',
      }
    : {
        bg: '#f5f5f7',
        panel: '#ffffff',
        border: 'rgba(33,45,68,0.1)',
        rowBorder: 'rgba(33,45,68,0.045)',
        text: '#1d1d1f',
        muted: '#636366',
        accent: '#326bdf',
        live: '#2c6b43',
        pill: '#eaf0ff',
        pillText: '#326bdf',
        brand: ['#eef3ff', '#dbe7ff'],
        brandBar: '#4b7de1',
        soft: 'rgba(99,99,102,0.1)',
      };

const MONO = 'ui-monospace';

function Panel(props: { children: JSX.Element; testID?: string; flex?: boolean }) {
  return (
    <View
      testID={props.testID}
      class={props.flex ? 'flex-1' : undefined}
      style={{
        minWidth: 0,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: tone().border,
        borderRadius: 16,
        borderCurve: 'continuous',
        backgroundColor: tone().panel,
        boxShadow: '0 1px 3px rgba(0,0,0,0.035)',
      }}
    >
      {props.children}
    </View>
  );
}

function HeaderButton(props: {
  testID: string;
  label: string;
  icon: string;
  onPress: () => void;
  iconOnly?: boolean;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={props.label}
      onPress={props.onPress}
      class="flex-row items-center justify-center"
      hoverStyle={{ backgroundColor: tone().soft }}
      style={{
        height: 32,
        minWidth: 32,
        gap: 6,
        paddingHorizontal: props.iconOnly ? 0 : 12,
        borderWidth: 1,
        borderColor: tone().border,
        borderRadius: 9,
        borderCurve: 'continuous',
        backgroundColor: tone().panel,
      }}
    >
      <Text style={{ fontSize: props.iconOnly ? 18 : 12, color: tone().muted }}>{props.icon}</Text>
      <If when={!props.iconOnly}>
        <Text style={{ fontSize: 12, fontWeight: '600', color: tone().text }}>{props.label}</Text>
      </If>
    </View>
  );
}

/** A table's columns: a header row and the rows under it, each cell `flex` wide. */
interface Column<T> {
  title: string;
  flex: number;
  cell: (row: T) => JSX.Element | string;
  mono?: boolean;
  align?: 'right';
}

function Table<T extends { key: string }>(props: {
  testID: string;
  columns: Column<T>[];
  rows: T[];
  empty: string;
}) {
  const cellText = (column: Column<T>, value: string) => (
    <Text
      class="truncate"
      tooltip={value.length > 24 ? value : undefined}
      style={{
        fontSize: 11,
        color: tone().text,
        fontFamily: column.mono ? MONO : undefined,
        textAlign: column.align,
      }}
    >
      {value}
    </Text>
  );
  return (
    <View testID={props.testID}>
      <View
        class="flex-row"
        style={{ borderBottomWidth: 1, borderBottomColor: tone().border, paddingVertical: 10 }}
      >
        {props.columns.map((column) => (
          <View style={{ flex: column.flex, minWidth: 0, paddingHorizontal: 11 }}>
            <Text
              class="truncate"
              style={{
                fontSize: 11,
                fontWeight: '600',
                color: tone().muted,
                textAlign: column.align,
              }}
            >
              {column.title}
            </Text>
          </View>
        ))}
      </View>
      <If
        when={props.rows.length}
        else={
          <View class="items-center justify-center" style={{ height: 104 }}>
            <Text style={{ fontSize: 11, color: tone().muted }}>{props.empty}</Text>
          </View>
        }
      >
        <Each of={props.rows} key={(row) => row.key}>
          {(row) => (
            <View
              class="flex-row items-center"
              style={{
                minHeight: 34,
                paddingVertical: 9,
                borderBottomWidth: 1,
                borderBottomColor: tone().rowBorder,
              }}
            >
              {props.columns.map((column) => {
                const value = column.cell(row());
                return (
                  <View style={{ flex: column.flex, minWidth: 0, paddingHorizontal: 11 }}>
                    {typeof value === 'string' ? cellText(column, value) : value}
                  </View>
                );
              })}
            </View>
          )}
        </Each>
      </If>
    </View>
  );
}

function Pill(props: { text: string; color?: string; background?: string }) {
  return (
    <View
      class="self-start"
      style={{
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 6,
        borderCurve: 'continuous',
        backgroundColor: props.background ?? tone().soft,
      }}
    >
      <Text
        class="truncate"
        style={{ fontSize: 10, fontWeight: '600', color: props.color ?? tone().muted }}
      >
        {props.text}
      </Text>
    </View>
  );
}

function Summary() {
  const stats = () => {
    const summary = developerSummary();
    return [
      [dt().resources.cpu, formatCpu(summary.cpu)],
      [dt().resources.rss, formatBytes(summary.rss)],
      [dt().system.totalMemory, formatBytes(summary.totalMemory)],
      [dt().system.freeMemory, formatBytes(summary.freeMemory)],
      [dt().processes.title, String(summary.processCount)],
      [dt().tasks.title, String(summary.taskCount)],
    ];
  };
  return (
    <Panel testID="developer-summary">
      <View class="flex-row" role="group" accessibilityLabel={dt().resources.title}>
        {stats().map(([label, value], index) => (
          <View
            class="flex-1"
            style={{
              minWidth: 0,
              paddingVertical: 14,
              paddingHorizontal: 16,
              borderLeftWidth: index ? 1 : 0,
              borderLeftColor: tone().border,
            }}
          >
            <Text class="truncate" style={{ fontSize: 10, fontWeight: '600', color: tone().muted }}>
              {label}
            </Text>
            <Text
              class="truncate"
              style={{
                marginTop: 5,
                fontSize: 20,
                fontWeight: '600',
                letterSpacing: -0.4,
                color: tone().text,
                fontVariant: ['tabular-nums'],
              }}
            >
              {value}
            </Text>
          </View>
        ))}
      </View>
    </Panel>
  );
}

function matches(item: object, kernel: string, query: string): boolean {
  const row = item as Partial<EventRow & CommandRow & TaskRow>;
  if (kernel !== 'all' && row.kernel !== kernel) return false;
  if (!query) return true;
  return [
    row.kind,
    row.kernel,
    row.message,
    row.command,
    row.result,
    row.backend,
    row.id,
    row.status,
  ]
    .join(' ')
    .toLowerCase()
    .includes(query);
}

/** Electron's console panel: Console and Commands tabs, search, kernel filter, Auto-scroll and
 * Clear view over the events or commands table. */
function ConsolePanel() {
  const tab = signal<'console' | 'commands'>('console');
  const query = signal('');
  const kernel = signal('all');
  const autoScroll = signal(true);
  const cleared = signal(new Set<string>());
  let scroller: { scrollTo(options: { y: number; animated?: boolean }): void } | undefined;
  const kernels = () => {
    const values = new Set<string>();
    const data = developerSample();
    for (const item of [
      ...(data?.processes ?? []),
      ...(data?.events ?? []),
      ...(data?.tasks ?? []),
      ...(data?.commands ?? []),
    ])
      if (item.kernel) values.add(item.kernel);
    return [...values].sort((a, b) => a.localeCompare(b));
  };
  const filtered = <T extends { key: string; time: number | null }>(rows: T[]) =>
    rows
      .filter(
        (row) => !cleared().has(row.key) && matches(row, kernel(), query().trim().toLowerCase()),
      )
      .sort((a, b) => (a.time ?? 0) - (b.time ?? 0));
  const events = () => filtered(developerSample()?.events ?? []);
  const commands = () => filtered(developerSample()?.commands ?? []);
  effect(() => {
    events().at(-1)?.key;
    if (autoScroll() && tab() === 'console') scroller?.scrollTo({ y: 1e9, animated: false });
  });
  const clear = () => {
    const next = new Set(cleared());
    for (const row of tab() === 'console' ? events() : commands()) next.add(row.key);
    cleared.set(next);
  };
  const tabButton = (id: 'console' | 'commands', title: string) => (
    <View
      role="tab"
      testID={`developer-tab-${id}`}
      accessibilityState={{ selected: tab() === id }}
      onPress={() => tab.set(id)}
      class="items-center justify-center"
      style={{
        minHeight: 28,
        paddingHorizontal: 12,
        borderRadius: 7,
        borderCurve: 'continuous',
        backgroundColor: tab() === id ? tone().panel : 'transparent',
        boxShadow: tab() === id ? '0 1px 4px rgba(0,0,0,0.12)' : undefined,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          fontWeight: '500',
          color: tab() === id ? tone().text : tone().muted,
        }}
      >
        {title}
      </Text>
    </View>
  );
  const nothing = () =>
    tab() === 'console'
      ? (developerSample()?.events.length ?? 0) > 0
        ? dt().events.noMatch
        : dt().events.empty
      : (developerSample()?.commands.length ?? 0) > 0
        ? dt().console.filterResults
        : dt().commands.empty;
  return (
    <Panel testID="developer-console">
      <View
        class="flex-row items-center"
        style={{
          minHeight: 50,
          gap: 10,
          paddingHorizontal: 14,
          paddingVertical: 9,
          borderBottomWidth: 1,
          borderBottomColor: tone().border,
        }}
      >
        <View
          role="tablist"
          accessibilityLabel={dt().app.title}
          class="flex-row"
          style={{
            gap: 2,
            padding: 3,
            borderRadius: 10,
            borderCurve: 'continuous',
            backgroundColor: tone().soft,
          }}
        >
          {tabButton('console', dt().console.consoleTab)}
          {tabButton('commands', dt().console.commandsTab)}
        </View>
        <View
          class="flex-1 flex-row items-center"
          style={{
            height: 32,
            minWidth: 150,
            gap: 5,
            paddingHorizontal: 8,
            borderWidth: 1,
            borderColor: tone().border,
            borderRadius: 9,
            borderCurve: 'continuous',
            backgroundColor: tone().bg,
          }}
        >
          <Text style={{ fontSize: 13, color: tone().muted }}>⌕</Text>
          <Input
            testID="developer-search"
            class="flex-1"
            value={query()}
            onChange={({ value }) => query.set(value)}
            placeholder={dt().console.searchPlaceholder}
            accessibilityLabel={dt().console.search}
            style={{ fontSize: 11, color: tone().text, backgroundColor: 'transparent' }}
          />
        </View>
        <PopUp
          testID="developer-kernel"
          label={dt().console.kernel}
          width={130}
          value={kernel()}
          onChange={(value) => kernel.set(value)}
          items={[
            { value: 'all', title: dt().console.allKernels },
            ...kernels().map((value) => ({ value, title: value })),
          ]}
        />
        <View class="flex-row items-center" style={{ gap: 6 }}>
          <Toggle
            testID="developer-autoscroll"
            label={dt().console.autoScroll}
            checked={autoScroll()}
            onChange={(checked) => autoScroll.set(checked)}
          />
          <Text style={{ fontSize: 11, color: tone().muted }}>{dt().console.autoScroll}</Text>
        </View>
        <View
          role="button"
          testID="developer-clear"
          accessibilityState={{
            disabled: !(tab() === 'console' ? events() : commands()).length,
          }}
          disabled={!(tab() === 'console' ? events() : commands()).length}
          onPress={clear}
          class="items-center justify-center"
          style={{
            minHeight: 29,
            paddingHorizontal: 8,
            borderWidth: 1,
            borderColor: tone().border,
            borderRadius: 7,
            borderCurve: 'continuous',
            opacity: (tab() === 'console' ? events() : commands()).length ? 1 : 0.45,
          }}
        >
          <Text style={{ fontSize: 10, color: tone().text }}>{dt().action.clearView}</Text>
        </View>
      </View>
      <Scroll
        ref={(node) => (scroller = node as typeof scroller)}
        style={{ minHeight: 122, maxHeight: 292 }}
      >
        <If
          when={tab() === 'console'}
          else={
            <Table<CommandRow>
              testID="developer-commands"
              rows={commands()}
              empty={nothing()}
              columns={[
                {
                  title: dt().commands.time,
                  flex: 1.1,
                  cell: (row) => formatTime(row.time),
                  mono: true,
                },
                { title: dt().commands.command, flex: 3, cell: (row) => row.command || EMPTY },
                { title: dt().commands.result, flex: 2, cell: (row) => row.result || EMPTY },
                {
                  title: dt().commands.kernel,
                  flex: 1.3,
                  cell: (row) => row.kernel || EMPTY,
                  mono: true,
                },
                { title: dt().commands.backend, flex: 1.1, cell: (row) => row.backend },
              ]}
            />
          }
        >
          <Table<EventRow>
            testID="developer-events"
            rows={events()}
            empty={nothing()}
            columns={[
              {
                title: dt().events.time,
                flex: 1.1,
                cell: (row) => formatTime(row.time),
                mono: true,
              },
              {
                title: dt().events.kind,
                flex: 1.2,
                cell: (row) => (
                  <Pill text={row.kind} color={tone().pillText} background={tone().pill} />
                ),
              },
              {
                title: dt().events.kernel,
                flex: 1.3,
                cell: (row) => row.kernel || EMPTY,
                mono: true,
              },
              { title: dt().events.pid, flex: 0.8, cell: (row) => row.pid || EMPTY, mono: true },
              { title: dt().events.backend, flex: 1.1, cell: (row) => row.backend },
              { title: dt().events.message, flex: 4, cell: (row) => row.message || EMPTY },
            ]}
          />
        </If>
      </Scroll>
      <If when={developerPaused()}>
        <View class="flex-row" style={{ gap: 6, paddingVertical: 8, paddingHorizontal: 14 }}>
          <Text style={{ fontSize: 11, color: tone().muted }}>Ⅱ</Text>
          <Text style={{ fontSize: 11, color: tone().muted }}>{dt().console.pauseHint}</Text>
        </View>
      </If>
    </Panel>
  );
}

function SectionHeading(props: { title: string; count: number; extra?: JSX.Element }) {
  return (
    <View
      class="flex-row items-center justify-between"
      style={{
        minHeight: 50,
        paddingHorizontal: 14,
        borderBottomWidth: 1,
        borderBottomColor: tone().border,
      }}
    >
      <View class="flex-row items-baseline" style={{ gap: 8 }}>
        <Text style={{ fontSize: 13, fontWeight: '600', color: tone().text }}>{props.title}</Text>
        <Text style={{ fontSize: 11, color: tone().muted }}>{String(props.count)}</Text>
      </View>
      {props.extra}
    </View>
  );
}

function Processes() {
  const rows = () =>
    [...(developerSample()?.processes ?? [])].sort(
      (a, b) => (b.cpuPercent ?? 0) - (a.cpuPercent ?? 0) || a.pid.localeCompare(b.pid),
    );
  return (
    <Panel testID="developer-processes" flex>
      <SectionHeading title={dt().processes.title} count={rows().length} />
      <Scroll style={{ maxHeight: 286 }}>
        <Table<ProcessRow>
          testID="developer-process-table"
          rows={rows()}
          empty={dt().processes.empty}
          columns={[
            { title: dt().processes.pid, flex: 1, cell: (row) => row.pid || EMPTY, mono: true },
            { title: dt().processes.role, flex: 1.2, cell: (row) => <Pill text={row.role} /> },
            {
              title: dt().processes.name,
              flex: 2,
              cell: (row) => (row.kernel ? `${row.name} · ${row.kernel}` : row.name),
            },
            {
              title: dt().processes.cpu,
              flex: 1,
              cell: (row) => formatCpu(row.cpuPercent),
              align: 'right',
            },
            {
              title: dt().processes.rss,
              flex: 1.1,
              cell: (row) => formatBytes(row.rssBytes),
              align: 'right',
            },
            {
              title: dt().processes.source,
              flex: 1.1,
              cell: (row) => row.source || dt().resources.main,
            },
          ]}
        />
      </Scroll>
    </Panel>
  );
}

function Tasks() {
  const rows = () => developerSample()?.tasks ?? [];
  const counts = () => {
    const result = { queued: 0, running: 0, failed: 0 };
    for (const row of rows()) {
      const state = stateKey(row.status);
      if (state in result) result[state as keyof typeof result]++;
    }
    return result;
  };
  return (
    <Panel testID="developer-tasks" flex>
      <SectionHeading
        title={dt().tasks.title}
        count={rows().length}
        extra={
          <View class="flex-row" style={{ gap: 8 }}>
            <If when={counts().queued}>
              <Text style={{ fontSize: 11, color: tone().muted }}>
                {`${counts().queued} ${dt().state.queued}`}
              </Text>
            </If>
            <If when={counts().running}>
              <Text style={{ fontSize: 11, color: tone().muted }}>
                {`${counts().running} ${dt().state.running}`}
              </Text>
            </If>
            <If when={counts().failed}>
              <Text style={{ fontSize: 11, color: '#d92d20' }}>
                {`${counts().failed} ${dt().state.failed}`}
              </Text>
            </If>
          </View>
        }
      />
      <Scroll style={{ maxHeight: 286 }}>
        <Table<TaskRow>
          testID="developer-task-table"
          rows={rows()}
          empty={dt().tasks.empty}
          columns={[
            { title: dt().tasks.id, flex: 1, cell: (row) => row.id, mono: true },
            { title: dt().tasks.label, flex: 1.6, cell: (row) => row.label || row.kind },
            { title: dt().tasks.kernel, flex: 1.2, cell: (row) => row.kernel || EMPTY, mono: true },
            {
              title: dt().tasks.status,
              flex: 1.1,
              cell: (row) => <Pill text={dt().state[stateKey(row.status)]} />,
            },
            {
              title: dt().tasks.progress,
              flex: 0.9,
              cell: (row) =>
                row.progress === null ? EMPTY : `${Math.round(Math.min(100, row.progress))}%`,
            },
            { title: dt().tasks.page, flex: 0.7, cell: (row) => row.page || EMPTY },
            {
              title: dt().tasks.startedAt,
              flex: 1.1,
              cell: (row) => formatTime(row.startedAt),
              mono: true,
            },
          ]}
        />
      </Scroll>
    </Panel>
  );
}

/** Electron's developer console (`DeveloperWindow.vue`): the sampling status, Refresh now, Copy
 * diagnostics and Pause sampling; the six figures; the backend's events and commands; and the
 * processes and the task queue, every second while sampling runs. Its Quick tests, resource
 * history and renderer frame metrics are Electron's alone. */
function DeveloperConsole() {
  const copied = signal(false);
  const copyFailed = signal(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  const copy = () => {
    copyFailed.set(false);
    Clipboard.writeText(diagnosticsText())
      .then(() => {
        copied.set(true);
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => copied.set(false), 2400);
      })
      .catch(() => copyFailed.set(true));
  };
  const status = () =>
    developerPaused()
      ? dt().status.paused
      : developerRefreshing() && !developerSample()
        ? dt().status.refreshing
        : developerSample()
          ? dt().status.live
          : dt().status.waiting;
  return (
    <Scroll
      testID="developer-console-window"
      class="flex-1"
      style={{ backgroundColor: tone().bg, direction: uiDirection() }}
      contentStyle={{ paddingTop: 21, paddingHorizontal: 20, paddingBottom: 28, gap: 18 }}
    >
      <View class="flex-row items-center justify-between" style={{ gap: 26 }}>
        <View class="flex-row items-center" style={{ gap: 13, minWidth: 0, flexShrink: 1 }}>
          <View
            class="flex-row items-end justify-center"
            style={{
              width: 34,
              height: 34,
              padding: 9,
              gap: 3,
              borderWidth: 1,
              borderColor: 'rgba(50,107,223,0.16)',
              borderRadius: 10,
              borderCurve: 'continuous',
              backgroundImage: `linear-gradient(145deg, ${tone().brand[0]}, ${tone().brand[1]})`,
            }}
          >
            {[9, 15, 11].map((height) => (
              <View
                style={{ width: 4, height, borderRadius: 2, backgroundColor: tone().brandBar }}
              />
            ))}
          </View>
          <View style={{ minWidth: 0 }}>
            <Text role="header" style={{ fontSize: 18, fontWeight: '600', color: tone().text }}>
              {dt().app.title}
            </Text>
            <Text class="truncate" style={{ marginTop: 3, fontSize: 12, color: tone().muted }}>
              {dt().app.subtitle}
            </Text>
          </View>
        </View>
        <View class="flex-row items-center" style={{ gap: 8 }}>
          <View
            testID="developer-status"
            role="status"
            class="flex-row items-center"
            style={{ gap: 7, paddingHorizontal: 10, minHeight: 29 }}
          >
            <View
              style={{
                width: 7,
                height: 7,
                borderRadius: 3.5,
                backgroundColor: developerPaused() ? tone().muted : '#34c759',
              }}
            />
            <Text style={{ fontSize: 11, fontWeight: '500', color: tone().live }}>{status()}</Text>
            <If when={developerSample()}>
              {(data) => (
                <Text style={{ fontSize: 11, color: tone().muted }}>
                  {dt().status.updated.replace('{time}', formatTime(data().sampledAt))}
                </Text>
              )}
            </If>
          </View>
          <HeaderButton
            testID="developer-refresh"
            label={dt().action.refresh}
            icon="↻"
            iconOnly
            onPress={refreshDeveloper}
          />
          <HeaderButton
            testID="developer-copy"
            label={copied() ? dt().action.copied : dt().action.copyDiagnostics}
            icon="⧉"
            onPress={copy}
          />
          <HeaderButton
            testID="developer-pause"
            label={developerPaused() ? dt().action.resume : dt().action.pause}
            icon={developerPaused() ? '▶' : 'Ⅱ'}
            onPress={toggleDeveloperPaused}
          />
        </View>
      </View>
      <If when={developerError()}>
        <View
          role="alert"
          class="flex-row items-center"
          style={{
            gap: 10,
            paddingVertical: 10,
            paddingHorizontal: 14,
            borderRadius: 12,
            borderCurve: 'continuous',
            backgroundColor: 'rgba(217,45,32,0.1)',
          }}
        >
          <Text class="flex-1" style={{ fontSize: 12, color: '#d92d20' }}>
            {dt().error.snapshot}
          </Text>
          <Text
            role="button"
            onPress={refreshDeveloper}
            style={{ fontSize: 12, color: tone().accent }}
          >
            {dt().action.refresh}
          </Text>
        </View>
      </If>
      <If when={copyFailed()}>
        <Text role="status" style={{ fontSize: 12, color: '#d92d20' }}>
          {dt().error.copy}
        </Text>
      </If>
      <If
        when={developerSample()}
        else={
          <View class="items-center" style={{ paddingVertical: 60, gap: 8 }}>
            <Text style={{ fontSize: 15, fontWeight: '600', color: tone().text }}>
              {dt().empty.title}
            </Text>
            <Text style={{ maxWidth: 420, fontSize: 12, textAlign: 'center', color: tone().muted }}>
              {dt().empty.body}
            </Text>
          </View>
        }
      >
        <Summary />
        <ConsolePanel />
        <View class="flex-row" style={{ gap: 14, flexWrap: 'wrap' }}>
          <View style={{ flexGrow: 1, flexBasis: 360, minWidth: 0 }}>
            <Processes />
          </View>
          <View style={{ flexGrow: 1, flexBasis: 360, minWidth: 0 }}>
            <Tasks />
          </View>
        </View>
      </If>
    </Scroll>
  );
}

/** The developer console's window, Electron's 1120 × 790 (at least 760 × 560) "PDFMathReader ·
 * Developer", open while Developer mode is on; closing it turns Developer mode off. */
export function DeveloperWindow() {
  if (!isAvailable) return null;
  return (
    <Window
      id={DEVELOPER_WINDOW}
      title="PDFMathReader · Developer"
      defaultSize={{ width: 1120, height: 790 }}
      minSize={{ width: 760, height: 560 }}
      defaultPosition="center"
      open={developerOpen()}
      onOpenChange={({ open }) => {
        if (!open) closeDeveloper();
      }}
    >
      {() => <DeveloperConsole />}
    </Window>
  );
}
