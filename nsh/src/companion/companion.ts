import { readFile } from 'fs/promises';
import { effect, signal, untracked } from 'nsh';
import { AlertDialog } from 'nsh/base';
import process from 'process';
import { Pdf, UserData } from 'pdf-native';
import { at } from '../aids/strings';
import { spawnNode } from '../backend';
import { preferences, translationProfile } from '../settings/preferences';
import { kernelService } from '../translation/engines';

/** Kernel sharing with iPhone and iPad as `backend/companion.mjs` reports it. */
export interface CompanionState {
  /** Sharing is switched on (it stays on across launches). */
  enabled: boolean;
  /** The sharing backend listens on the local network. */
  running: boolean;
  /** Where a device reaches it: `http://<name>.local:<port>`, then each address. */
  addresses: string[];
  pairingCode: string;
  discovery: boolean;
  advertising: boolean;
  /** Why sharing is on but not running; `port-in-use:<port>` when the port is taken. */
  error: string;
}

/** A device that reached the shared kernels, as `/companion` routes count them. */
export interface CompanionConnection {
  id: string;
  name: string;
  address: string;
  userAgent: string;
  connectedAt: number;
  lastSeenAt: number;
  activeJobs: number;
}

/** The state, `null` until the helper has reported (it runs only once sharing was used). */
export const companionState = signal<CompanionState | null>(null);
/** The devices connected while sharing runs, polled every five seconds as Electron does. */
export const companionConnections = signal<CompanionConnection[]>([]);
/** Whether `backend/companion.mjs` runs: documents are shared and held only meanwhile. */
export const companionHelperRunning = signal(false);

const KERNELS = ['pdf_math_fast', 'pdf_math_precise'] as const;
const POLL_INTERVAL_MS = 5000;

type Child = ReturnType<typeof spawnNode>;
let helper: Child | null = null;
let poll: ReturnType<typeof setInterval> | null = null;
/** Who waits for the helper's first state, and who for the answer to a command (by its id). */
const waiting: ((state: CompanionState) => void)[] = [];
const replies = new Map<number, (state: CompanionState) => void>();
/** Who waits for the answer to a document command, by its id. */
const answers = new Map<number, (answer: Record<string, unknown>) => void>();
const messageListeners = new Set<(message: Record<string, unknown>) => void>();
let nextCommand = 0;

let directory: string | undefined;

/** Keeps the sharing state in `dir` instead of the app's data directory: for hosts without
 * one, such as headless tests. Call it before sharing is first used. */
export function useCompanionDirectory(dir: string): void {
  directory = dir;
}

function dataDirectory(): string | undefined {
  return directory ?? process.dataDir ?? undefined;
}

/** Electron's data directory, whose `companion.json` (the pairing) both apps use. */
async function sharedDirectory(): Promise<string | undefined> {
  return directory ?? (await UserData.prepare().catch(() => undefined)) ?? dataDirectory();
}

function helperScript(): string {
  return Pdf.backendScript().replace(/serve\.mjs$/, 'companion.mjs');
}

function send(command: Record<string, unknown>): void {
  helper?.write(`${JSON.stringify(command)}\n`);
}

/** The translation settings and credentials the shared kernels use, in the shape Electron's
 * `getCompanionTranslationSettings` answers with: the current service of each kernel, its
 * fields named as the kernel names them. */
export async function companionTranslationSettings(): Promise<{
  preferences: { translationServices: Record<string, { id: string }> };
  credentials: Record<string, Record<string, Record<string, string>>>;
}> {
  const selection = untracked(translationProfile).translationService;
  const translationServices: Record<string, { id: string }> = {};
  const credentials: Record<string, Record<string, Record<string, string>>> = {};
  for (const kernel of KERNELS) {
    const service = await kernelService(kernel, selection).catch(() => selection);
    translationServices[kernel] = { id: service.id };
    credentials[kernel] = { [service.id]: { ...(service.values ?? {}) } };
  }
  return { preferences: { translationServices }, credentials };
}

function normalizeConnections(value: unknown): CompanionConnection[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .map((entry, index) => {
      const text = (key: string) =>
        typeof entry[key] === 'string' ? (entry[key] as string).trim() : '';
      const number = (key: string) =>
        Number.isFinite(Number(entry[key])) ? Number(entry[key]) : 0;
      return {
        id: String(entry.id || entry.address || entry.name || index),
        name: text('name'),
        address: text('address'),
        userAgent: text('userAgent'),
        connectedAt: number('connectedAt'),
        lastSeenAt: number('lastSeenAt'),
        activeJobs: Math.max(0, number('activeJobs')),
      };
    });
}

function handle(line: string): void {
  if (!line.startsWith('PMR_COMPANION ')) return;
  let message: Record<string, unknown>;
  try {
    message = JSON.parse(line.slice('PMR_COMPANION '.length)) as Record<string, unknown>;
  } catch {
    return;
  }
  if (message.type !== 'state' && typeof message.reply === 'number') {
    answers.get(message.reply)?.(message);
    answers.delete(message.reply);
    return;
  }
  for (const listener of messageListeners) listener(message);
  if (message.type === 'state') {
    const { reply, ...state } = message as unknown as CompanionState & { reply?: number };
    delete (state as { type?: unknown }).type;
    companionState.set(state);
    for (const resolve of waiting.splice(0)) resolve(state);
    if (reply !== undefined) {
      replies.get(reply)?.(state);
      replies.delete(reply);
    }
    if (state.running && !poll) {
      poll = setInterval(() => send({ type: 'connections' }), POLL_INTERVAL_MS);
      send({ type: 'connections' });
    } else if (!state.running && poll) {
      clearInterval(poll);
      poll = null;
      companionConnections.set([]);
    }
  } else if (message.type === 'connections') {
    companionConnections.set(normalizeConnections(message.connections));
  } else if (message.type === 'settings-request') {
    const id = message.id;
    companionTranslationSettings().then(
      (settings) => send({ type: 'settings', id, settings }),
      (error: unknown) => send({ type: 'settings', id, error: String(error) }),
    );
  }
}

/** Starts `backend/companion.mjs` once; it reads `companion.json` and shares the kernels again
 * when sharing was on. Resolves with its first state. */
async function startHelper(): Promise<CompanionState> {
  const shared = helper ? undefined : await sharedDirectory();
  const first = new Promise<CompanionState>((resolve) => waiting.push(resolve));
  if (helper) {
    send({ type: 'state' });
    return first;
  }
  const args = [helperScript(), '--data-dir', dataDirectory() ?? ''];
  if (shared) args.push('--shared-dir', shared);
  if (untracked(preferences).companionDiscoveryEnabled) args.push('--discovery');
  let child: Child;
  try {
    child = spawnNode(args);
  } catch (error) {
    settle(stopped(String(error)));
    return first;
  }
  helper = child;
  companionHelperRunning.set(true);
  const stderr: string[] = [];
  child.on('stdout', handle);
  child.on('stderr', (line) => {
    stderr.push(line);
    if (stderr.length > 20) stderr.shift();
  });
  child.on('exit', () => {
    if (helper !== child) return;
    helper = null;
    companionHelperRunning.set(false);
    for (const resolve of answers.values()) resolve({ error: at('companionFailed') });
    answers.clear();
    if (poll) clearInterval(poll);
    poll = null;
    companionConnections.set([]);
    settle(stopped(stderr.slice(-3).join('\n') || at('companionFailed')));
  });
  return first;
}

/** The state once the helper is gone (or could not start): sharing as last reported, not
 * running, with why. */
function stopped(error: string): CompanionState {
  const last = untracked(companionState);
  return {
    enabled: last?.enabled ?? false,
    pairingCode: last?.pairingCode ?? '',
    discovery: last?.discovery ?? false,
    running: false,
    addresses: [],
    advertising: false,
    error,
  };
}

/** Shows `state` and answers everyone still waiting, so no command waits on a helper that
 * is gone. */
function settle(state: CompanionState): void {
  companionState.set(state);
  for (const resolve of waiting.splice(0)) resolve(state);
  for (const resolve of replies.values()) resolve(state);
  replies.clear();
}

/** Sends a command and resolves with the state that answers it. */
async function command(message: Record<string, unknown>): Promise<CompanionState> {
  if (!helper) {
    const first = await startHelper();
    if (!helper) return first;
  }
  const id = ++nextCommand;
  const answer = new Promise<CompanionState>((resolve) => replies.set(id, resolve));
  send({ ...message, id });
  return answer;
}

/** Sends a document command (`backend/companion.mjs`) to the running helper and resolves with
 * its answer; `{ error }` when the helper is not running or goes away. */
export function companionRequest(
  message: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  if (!helper) return Promise.resolve({ error: 'Kernel sharing is not running.' });
  const id = ++nextCommand;
  const answer = new Promise<Record<string, unknown>>((resolve) => answers.set(id, resolve));
  send({ ...message, id });
  return answer;
}

/** Calls `listener` with each message the helper sends on its own (`document-changes`). Returns
 * the unsubscribe. */
export function onCompanionMessage(
  listener: (message: Record<string, unknown>) => void,
): () => void {
  messageListeners.add(listener);
  return () => messageListeners.delete(listener);
}

/** Turns kernel sharing on or off (it is remembered across launches). */
export function setCompanionSharing(enabled: boolean): Promise<CompanionState> {
  return command({ type: 'enable', enabled });
}

/** Makes a new pairing code; devices paired with the old one have to enter it again. */
export function regeneratePairingCode(): Promise<CompanionState> {
  return command({ type: 'regenerate' });
}

/** Shares the kernels again at launch when sharing was on when the app quit, and starts the
 * helper while sharing is off when a device has opened documents here before: their locks and
 * changes live in `companion-documents.json`, as Electron's main process keeps its local store. */
export async function resumeCompanionSharing(): Promise<void> {
  const dir = dataDirectory();
  if (!dir) return;
  const shared = await sharedDirectory();
  try {
    const text = await readFile(`${shared}/companion.json`, 'utf8').catch(() =>
      readFile(`${dir}/companion.json`, 'utf8'),
    );
    if ((JSON.parse(text) as { enabled?: unknown }).enabled === true) {
      await startHelper();
      return;
    }
  } catch {
    /* Sharing has never been turned on. */
  }
  try {
    await readFile(`${dir}/companion-documents.json`, 'utf8');
    await startHelper();
  } catch {
    /* No device has opened documents here. */
  }
}

effect(() => {
  const discovery = preferences().companionDiscoveryEnabled;
  untracked(() => {
    if (helper) send({ type: 'discovery', enabled: discovery });
  });
});

/** The dialog's text for `state`, as Electron's `companion-server.mjs` `detail()`. */
export function companionDetail(state: CompanionState | null): string {
  if (!state || (!state.enabled && !state.error)) return at('companionOff');
  if (!state.running) {
    const port = /^port-in-use:(\d*)$/.exec(state.error);
    const reason = port ? at('companionPortInUse', { port: port[1] || '8891' }) : state.error;
    return reason ? `${at('companionFailed')}\n\n${reason}` : at('companionStarting');
  }
  return [
    at('companionInstructions'),
    '',
    `${at('companionAddress')}: ${state.addresses[0] ?? ''}`,
    ...state.addresses.slice(1).map((address) => `    ${address}`),
    '',
    `${at('companionPairingCode')}: ${state.pairingCode}`,
    '',
    at('companionKeepOpen'),
  ].join('\n');
}

/** Translation › Share Kernels with iPhone and iPad…: Electron's native dialog, redrawn after
 * each change. Off: Turn On or Cancel; on: OK, Turn Off or New Pairing Code. */
export async function showCompanionDialog(): Promise<void> {
  let state = await startHelper();
  for (;;) {
    const actions = state.enabled
      ? [
          { label: at('companionOk'), id: 'ok' },
          { label: at('companionTurnOff'), id: 'off', role: 'destructive' as const },
          { label: at('companionNewCode'), id: 'regenerate' },
        ]
      : [
          { label: at('companionTurnOn'), id: 'on' },
          { label: at('companionCancel'), id: 'cancel', role: 'cancel' as const },
        ];
    const { action } = await AlertDialog.show({
      title: at('companionTitle'),
      description: companionDetail(state),
      actions,
    });
    if (action === 'on') state = await setCompanionSharing(true);
    else if (action === 'off') {
      await setCompanionSharing(false);
      return;
    } else if (action === 'regenerate') state = await regeneratePairingCode();
    else return;
  }
}
