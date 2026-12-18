import { batch, computed, signal, untracked } from 'nsh';
import { Window } from 'nsh/desktop';
import { Diagnostics } from 'pdf-native';
import { backendPid, backendState, errorMessage, getJson, postJson } from '../backend';

/** Electron's `SAMPLE_INTERVAL`: the console asks for a sample every second. */
const SAMPLE_INTERVAL_MS = 1000;
const EMPTY = '—';

/** The developer console window's id. */
export const DEVELOPER_WINDOW = 'developer';

export interface ProcessRow {
  key: string;
  pid: string;
  role: string;
  name: string;
  kernel: string;
  command: string;
  cpuPercent: number | null;
  rssBytes: number | null;
  source: string;
}

export interface EventRow {
  key: string;
  time: number | null;
  kind: string;
  kernel: string;
  pid: string;
  message: string;
  backend: string;
}

export interface CommandRow {
  key: string;
  time: number | null;
  command: string;
  result: string;
  kernel: string;
  backend: string;
}

export interface TaskRow {
  key: string;
  id: string;
  kind: string;
  label: string;
  kernel: string;
  status: string;
  progress: number | null;
  page: string;
  queuedAt: number | null;
  startedAt: number | null;
  backend: string;
}

export interface Sample {
  sampledAt: number;
  system: { totalMemory: number; freeMemory: number };
  processes: ProcessRow[];
  events: EventRow[];
  commands: CommandRow[];
  tasks: TaskRow[];
}

type Raw = Record<string, unknown>;

const record = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const first = (item: Raw, keys: string[]): unknown =>
  keys.map((key) => item[key]).find((value) => value !== undefined && value !== null);
const text = (value: unknown) => (value === undefined || value === null ? '' : String(value));
const number = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
const time = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
};

/** Electron's `roleName`. */
function roleName(value: unknown, fallback: string): string {
  const role =
    text(value || fallback)
      .trim()
      .toLowerCase() || fallback;
  if (role.includes('render')) return 'renderer';
  if (role.includes('kernel') || role.includes('worker')) return 'kernel';
  if (role.includes('backend') || role.includes('server') || role.includes('service'))
    return 'backend';
  if (role.includes('main') || role.includes('browser')) return 'main';
  return role;
}

/** The reader window's backend, as Electron names each window's (`Reader <id>`). */
const BACKEND = 'Reader 1';

function processRow(raw: unknown, source: string, fallbackRole: string): ProcessRow {
  const item = record(raw);
  const pid = text(first(item, ['pid', 'processId', 'id']));
  const role = roleName(first(item, ['role', 'type', 'kind']), fallbackRole);
  const command = first(item, ['command', 'argv', 'commandLine', 'args']);
  return {
    key: `${pid || 'unknown'}:${role}:${source}`,
    pid,
    role,
    name: text(first(item, ['name', 'processName', 'label', 'command']) ?? role) || role,
    kernel: text(item.kernel),
    command: Array.isArray(command) ? command.join(' ') : text(command),
    cpuPercent: number(first(item, ['cpuPercent', 'cpu', 'cpuUsage'])),
    rssBytes: number(first(item, ['rssBytes', 'rss', 'residentBytes', 'memoryBytes'])),
    source,
  };
}

/** Electron's `normalizeSnapshot` for the one backend this app runs: its events, tasks and
 * processes, and the commands among its events (`spawn`, `stdin`, `command`, `request`, …). */
function normalize(snapshot: unknown, own: ProcessRow[], memory: number[]): Sample {
  const raw = record(snapshot);
  const events: EventRow[] = list(raw.events).map((value, index) => {
    const item = record(value);
    const id = text(first(item, ['id', 'eventId', 'sequence'])) || String(index + 1);
    return {
      key: `event:${id}`,
      time: time(first(item, ['time', 'timestamp', 'createdAt', 'at'])),
      kind: text(first(item, ['kind', 'type', 'level'])) || 'event',
      kernel: text(first(item, ['kernel', 'engine', 'service'])),
      pid: text(first(item, ['pid', 'processId'])),
      message: text(first(item, ['message', 'text', 'detail', 'output', 'error'])),
      backend: BACKEND,
    };
  });
  const commands: CommandRow[] = events
    .filter((event) => /spawn|stdin|command|request|response|invoke/i.test(event.kind))
    .map((event) => ({
      key: event.key.replace('event:', 'command:'),
      time: event.time,
      command: event.message || 'command',
      result: '',
      kernel: event.kernel,
      backend: event.backend,
    }));
  const tasks: TaskRow[] = list(raw.tasks).map((value, index) => {
    const item = record(value);
    const id = text(first(item, ['id', 'taskId', 'requestId'])) || String(index + 1);
    const progress = number(first(item, ['progress', 'percent', 'percentage']));
    return {
      key: `task:${id}:${index}`,
      id,
      kind: text(first(item, ['kind', 'type', 'operation', 'name'])) || 'task',
      label: text(first(item, ['label', 'title', 'description'])),
      kernel: text(first(item, ['kernel', 'engine', 'service'])),
      status: text(first(item, ['status', 'state', 'phase'])) || 'unknown',
      progress: progress === null ? null : progress <= 1 ? progress * 100 : progress,
      page: text(first(item, ['page', 'pageNumber', 'pageIndex'])),
      queuedAt: time(first(item, ['queuedAt', 'enqueuedAt', 'createdAt'])),
      startedAt: time(first(item, ['startedAt', 'runningAt'])),
      backend: BACKEND,
    };
  });
  const processes = [...own];
  const seen = new Set(processes.map((row) => row.pid));
  for (const value of list(raw.processes)) {
    const row = processRow(value, BACKEND, 'backend');
    if (row.pid && seen.has(row.pid)) continue;
    seen.add(row.pid);
    processes.push(row);
  }
  return {
    sampledAt: Date.now(),
    system: { totalMemory: memory[0] ?? 0, freeMemory: memory[1] ?? 0 },
    processes,
    events,
    commands,
    tasks,
  };
}

/** Whether the developer console is open: Settings › Advanced › Developer mode. */
export const developerOpen = signal(false);
/** The last sample, `null` before the first. */
export const developerSample = signal<Sample | null>(null);
export const developerPaused = signal(false);
export const developerRefreshing = signal(false);
/** The last sample's failure, cleared by the next good one. */
export const developerError = signal<string | null>(null);

let timer: ReturnType<typeof setTimeout> | undefined;
/** CPU time per pid at the last sample, for the CPU percentages of this app and its backend. */
let lastCpu = new Map<string, { ns: number; at: number }>();

/** This app (Electron's main process) and its backend, sampled here as Electron's
 * `app.getAppMetrics()` reports its own processes. */
function ownProcesses(): ProcessRow[] {
  let rows: number[][] = [];
  const appPid = Diagnostics.appPid();
  try {
    rows = Diagnostics.processes([appPid, ...(backendPid ? [backendPid] : [])]);
  } catch {
    return [];
  }
  const now = Date.now();
  const next = new Map<string, { ns: number; at: number }>();
  const result = rows.map(([pid, rss, ns]) => {
    const key = String(pid);
    const last = lastCpu.get(key);
    next.set(key, { ns, at: now });
    const cpuPercent =
      last && now > last.at ? Math.max(0, ((ns - last.ns) / 1e6 / (now - last.at)) * 100) : null;
    const main = pid === appPid;
    return {
      key: `${key}:${main ? 'main' : 'backend'}:root`,
      pid: key,
      role: main ? 'main' : 'backend',
      name: main ? 'PDFMathReader' : 'node',
      kernel: '',
      command: '',
      cpuPercent,
      rssBytes: rss,
      source: '',
    };
  });
  lastCpu = next;
  return result;
}

/** Takes one sample: the backend's `/api/developer/snapshot` with this app's processes and the
 * machine's memory, as Electron's `developer:snapshot`. */
async function sample(): Promise<void> {
  developerRefreshing.set(true);
  try {
    const snapshot = await getJson<unknown>('/api/developer/snapshot', undefined, 2500);
    let memory: number[] = [];
    try {
      memory = Diagnostics.systemMemory();
    } catch {
      /* hosts without the extension report no memory */
    }
    const next = normalize(snapshot, ownProcesses(), memory);
    batch(() => {
      developerSample.set(next);
      developerError.set(null);
    });
  } catch (error) {
    developerError.set(errorMessage(error));
  } finally {
    developerRefreshing.set(false);
  }
}

function schedule(): void {
  clearTimeout(timer);
  if (!untracked(developerOpen) || untracked(developerPaused)) return;
  timer = setTimeout(() => {
    void sample().finally(schedule);
  }, SAMPLE_INTERVAL_MS);
}

/** Electron's `refreshNow`: a sample at once, then every second unless paused. */
export function refreshDeveloper(): void {
  void sample().finally(schedule);
}

/** Electron's `togglePaused`. */
export function toggleDeveloperPaused(): void {
  developerPaused.set(!untracked(developerPaused));
  if (untracked(developerPaused)) clearTimeout(timer);
  else refreshDeveloper();
}

/** Turns Developer mode on (Electron's `developer:open`): the backend starts recording its
 * diagnostics and the console window opens; on again, the window comes to the front. Rejects
 * when the backend cannot be reached. */
export async function openDeveloper(): Promise<void> {
  if (untracked(developerOpen)) {
    Window.get(DEVELOPER_WINDOW)?.focus();
    return;
  }
  if (untracked(backendState).status !== 'ready')
    throw new Error('The backend is not running, so there are no diagnostics to show.');
  await postJson('/api/developer/enabled', { enabled: true }, 2500);
  batch(() => {
    developerSample.set(null);
    developerError.set(null);
    developerPaused.set(false);
    developerOpen.set(true);
  });
  lastCpu = new Map();
  refreshDeveloper();
}

/** Turns Developer mode off (Electron's `developer:close` and the console window's `closed`):
 * the window closes and the backend stops recording and forgets its events. */
export function closeDeveloper(): void {
  clearTimeout(timer);
  developerOpen.set(false);
  if (untracked(backendState).status === 'ready')
    void postJson('/api/developer/enabled', { enabled: false }, 2500).catch(() => undefined);
}

/** Electron's `stateKey`. */
export function stateKey(
  value: string,
): 'queued' | 'running' | 'completed' | 'failed' | 'waiting' | 'unknown' {
  const state = value.toLowerCase();
  if (state.includes('queue')) return 'queued';
  if (state.includes('run') || state.includes('process')) return 'running';
  if (state.includes('complete') || state.includes('done') || state.includes('success'))
    return 'completed';
  if (state.includes('fail') || state.includes('error')) return 'failed';
  if (state.includes('wait') || state.includes('pending')) return 'waiting';
  return 'unknown';
}

/** Electron's `formatBytes`. */
export function formatBytes(value: number | null | undefined): string {
  if (!value || !Number.isFinite(value) || value <= 0) return EMPTY;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let amount = value;
  let index = 0;
  while (amount >= 1024 && index < units.length - 1) {
    amount /= 1024;
    index++;
  }
  const digits = amount >= 100 || index === 0 ? 0 : amount >= 10 ? 1 : 2;
  return `${amount.toFixed(digits)} ${units[index]}`;
}

/** Electron's `formatCpu`. */
export function formatCpu(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? EMPTY
    : `${value.toFixed(1)}%`;
}

/** Electron's `formatTime`: hours, minutes and seconds. */
export function formatTime(value: number | null): string {
  if (!value) return EMPTY;
  const date = new Date(value);
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

/** Electron's `primaryMetrics`: the summary strip's six figures. */
export const developerSummary = computed(() => {
  const data = developerSample();
  const processes = data?.processes ?? [];
  const sum = (field: 'cpuPercent' | 'rssBytes') => {
    const values = processes.map((row) => row[field]).filter((value) => value !== null);
    return values.length ? values.reduce((total, value) => total + value!, 0) : null;
  };
  return {
    cpu: sum('cpuPercent'),
    rss: sum('rssBytes'),
    totalMemory: data?.system.totalMemory ?? 0,
    freeMemory: data?.system.freeMemory ?? 0,
    processCount: processes.length,
    taskCount: data?.tasks.length ?? 0,
  };
});

/** Diagnostics as text for the clipboard (Electron's Copy diagnostics: the last sample as JSON). */
export function diagnosticsText(): string {
  return JSON.stringify(untracked(developerSample), null, 2);
}

export { EMPTY };
