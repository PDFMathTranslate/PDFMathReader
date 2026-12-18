// Shares this computer's Fast and Precise kernels with PDFMathReader on iPhone and iPad for the
// NSH client, as Electron's main process does with `companion-server.mjs`: while sharing is on,
// a dedicated backend also listens on the local network (port 8891 unless taken), behind a
// pairing code, and, with auto-discovery, is advertised over Bonjour (`dns-sd`). The sharing
// state and pairing code live in `<shared-dir>/companion.json`, Electron's own, so a device stays
// paired with both apps.
//
// The client talks to it in JSON lines. It writes commands to standard input:
//   {"type":"state"}                      report the state
// (each command may carry an `id`, which the state that answers it repeats as `reply`)
//   {"type":"enable","enabled":true}      turn sharing on or off
//   {"type":"regenerate"}                 make a new pairing code
//   {"type":"discovery","enabled":true}   advertise on the local network or stop
//   {"type":"connections"}                report the connected devices
//   {"type":"documents","documents":[…]}  share the library with devices (`companion-bridge.mjs`
//                                         `push`); answered by `documents` with each library id's
//                                         companion id
//   {"type":"claim","document":"<id>","sessionID":"…","accept":false}
//                                         hold a document for this Mac, as Electron's
//                                         `claimDesktopDocument`; answered by `claim` with the
//                                         `result` or the `error`, its `code` and `deviceName`,
//                                         and what devices changed in it (`changes`)
//   {"type":"release","document":"<id>","sessionID":"…"}  let it go again
//   {"type":"adopted","document":"<id>","nshId":"…"}     the app took a device's changes over
//   {"type":"settings","id":1,"settings":{…}} or {"type":"settings","id":1,"error":"…"}
// and reads `PMR_COMPANION {…}` lines from standard output: `state`, `connections` and
// `settings-request` (the translation settings and credentials the shared kernels use, asked
// for at each page as Electron's `getCompanionTranslationSettings`), and `document-changes`, what
// devices changed in the shared documents since the app took them over. It exits when standard
// input closes, which happens when the NSH app goes away.
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { createCompanionServer } from '../../electron/main/services/companion-server.mjs';
import { startServer } from '../../server/app.mjs';
import { createBridge } from './companion-bridge.mjs';
import { packagedResources } from './packaged-resources.mjs';

const SETTINGS_TIMEOUT_MS = 15_000;
/** How often the store's files are looked at for a device's changes. */
const CHANGES_POLL_MS = 1500;

const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string' },
    'shared-dir': { type: 'string' },
    'engines-dir': { type: 'string' },
    'uv-cache-dir': { type: 'string' },
    discovery: { type: 'boolean', default: false },
  },
});
if (!values['data-dir']) throw Error('--data-dir is required');

const dataDir = values['data-dir'];
/** Electron's data directory: the pairing and the translation cache are common to both apps. */
const sharedDir = values['shared-dir'] || dataDir;
if (sharedDir !== dataDir && !existsSync(join(sharedDir, 'companion.json')))
  await copyFile(join(dataDir, 'companion.json'), join(sharedDir, 'companion.json')).catch(
    () => {},
  );
const enginesRoot =
  values['engines-dir'] || process.env.PMR_ENGINES_DIR || join(dataDir, 'engines');
const electronUvCache = join(
  homedir(),
  'Library',
  'Application Support',
  'PDFMathReader',
  'engines',
  'uv-cache',
);
const uvCacheDir =
  values['uv-cache-dir'] ||
  process.env.PMR_UV_CACHE_DIR ||
  (existsSync(electronUvCache) ? electronUvCache : join(enginesRoot, 'uv-cache'));

const send = (message) => process.stdout.write(`PMR_COMPANION ${JSON.stringify(message)}\n`);

const pending = new Map();
let nextRequest = 0;

/** The client's translation settings and credentials, as `{ preferences, credentials }`. */
function translationSettings() {
  const id = ++nextRequest;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error('The app did not answer with its translation settings.'));
    }, SETTINGS_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    send({ type: 'settings-request', id });
  });
}

const backendOptions = () => ({
  port: 0,
  development: false,
  token: randomBytes(24).toString('hex'),
  cacheDir: join(sharedDir, 'translations'),
  enginesRoot,
  uvCacheDir,
  appVersion: 'nsh-pilot',
  pythonResourcesPath: packagedResources,
  getCompanionTranslationSettings: translationSettings,
});

const bridge = await createBridge(dataDir);
/** The documents this Mac holds, which a restarted sharing backend claims again
 * (Electron's `getDesktopClaims`). */
const desktopClaims = new Map();

let companion;
/** Why sharing is on but not running: the last start's error, with a port in use spelled
 * `port-in-use:<port>` for the client to word. */
let startError = '';

function state(reply) {
  const running = companion.running();
  send({
    type: 'state',
    enabled: companion.enabled(),
    running,
    addresses: running ? companion.addresses() : [],
    pairingCode: companion.enabled() ? companion.pairingCode() : '',
    discovery: companion.discoveryEnabled(),
    advertising: companion.advertising(),
    error: companion.enabled() && !running ? startError : '',
    ...(reply === undefined ? {} : { reply }),
  });
}

companion = await createCompanionServer({
  path: join(sharedDir, 'companion.json'),
  startBackend: async (options) => {
    try {
      const backend = await startServer(options);
      startError = '';
      return backend;
    } catch (error) {
      startError = /EADDRINUSE/.test(error?.message || '')
        ? `port-in-use:${options.companion?.port ?? ''}`
        : error?.message || 'The kernel sharing service could not start.';
      throw error;
    }
  },
  backendOptions,
  dialog: null,
  documents: bridge.documentsOptions,
  getDesktopClaims: () => [...desktopClaims.values()],
  discoveryEnabled: values.discovery === true,
  onStateChange: () => {
    if (companion) state();
  },
});

/** The answer to a document command, with the error's code and the device holding it. */
const failure = (error) => ({
  error: error?.message || String(error),
  ...(error?.code ? { code: error.code } : {}),
  ...(typeof error?.deviceName === 'string' ? { deviceName: error.deviceName } : {}),
});

/** Runs a document command and answers it; `false` for another kind of command. */
async function documentCommand(command) {
  const reply = { type: command.type, reply: command.id };
  try {
    if (command.type === 'documents') {
      send({ ...reply, ids: await bridge.push(command.documents ?? []) });
    } else if (command.type === 'claim') {
      const document = String(command.document);
      const result = await companion.claimDesktopDocument(document, command.sessionID, 'This Mac', {
        acceptCurrentRevision: command.accept === true,
      });
      if (result?.available !== false)
        desktopClaims.set(document, {
          id: document,
          sessionID: command.sessionID,
          deviceName: 'This Mac',
        });
      send({ ...reply, result, changes: await bridge.changes([document]) });
    } else if (command.type === 'release') {
      const document = String(command.document);
      const result = await companion.releaseDesktopDocument(document, command.sessionID);
      if (desktopClaims.get(document)?.sessionID === command.sessionID)
        desktopClaims.delete(document);
      send({ ...reply, result });
    } else if (command.type === 'adopted') {
      await bridge.adopted(String(command.document), String(command.nshId));
      reported = '';
      lastSeen = '';
      send({ ...reply, result: { adopted: true } });
    } else return false;
  } catch (error) {
    send({ ...reply, ...failure(error) });
  }
  return true;
}

/** The changes last reported, so the same ones are not sent again while the app takes them. */
let reported = '';
let lastSeen = '';
async function reportChanges() {
  const seen = await Promise.all(
    [bridge.paths.statePath, bridge.paths.recentsPath].map((path) =>
      stat(path).then(
        (info) => `${info.size}:${info.mtimeMs}`,
        () => '',
      ),
    ),
  );
  const key = seen.join('|');
  if (key === lastSeen) return;
  lastSeen = key;
  const changes = await bridge.changes();
  const text = JSON.stringify(changes);
  if (!changes.length || text === reported) return;
  reported = text;
  send({ type: 'document-changes', changes });
}
let polling = false;
setInterval(() => {
  if (polling) return;
  polling = true;
  reportChanges()
    .catch(() => {})
    .finally(() => {
      polling = false;
    });
}, CHANGES_POLL_MS).unref?.();

const lines = createInterface({ input: process.stdin });
lines.on('line', async (line) => {
  let command;
  try {
    command = JSON.parse(line);
  } catch {
    return;
  }
  try {
    if (command.type === 'settings') {
      const waiter = pending.get(command.id);
      if (!waiter) return;
      pending.delete(command.id);
      clearTimeout(waiter.timer);
      if (command.error) waiter.reject(Error(String(command.error)));
      else waiter.resolve(command.settings ?? {});
      return;
    }
    if (command.type === 'enable') await companion.setEnabled(command.enabled === true);
    else if (command.type === 'regenerate') await companion.regenerate();
    else if (command.type === 'discovery')
      await companion.setDiscoveryEnabled(command.enabled === true);
    else if (await documentCommand(command)) return;
    else if (command.type === 'connections') {
      send({ type: 'connections', connections: await companion.connections() });
      return;
    }
    state(command.id);
  } catch (error) {
    startError = error?.message || String(error);
    state(command.id);
  }
});
lines.on('close', async () => {
  await companion.close().catch(() => {});
  process.exit(0);
});

await companion.launch();
state();
