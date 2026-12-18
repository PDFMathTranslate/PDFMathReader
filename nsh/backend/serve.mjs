// Starts PDFMathReader's existing Node backend for the NSH client: headless
// (no Vite, no Electron), on a free 127.0.0.1 port, behind a per-launch token.
// Prints one `PMR_READY {"origin":…}` line once it listens and exits when its
// standard input closes, which happens when the NSH app goes away.
// The Fast and Precise kernels (Python environments, uv) go to
// `<data-dir>/engines`, or to `--engines-dir` / `PMR_ENGINES_DIR` when given,
// so test runs can share one installation.
// uv's download cache is shared with the Electron app when it has one, so a
// kernel the Electron app already installed installs here without downloading
// again; `--uv-cache-dir` / `PMR_UV_CACHE_DIR` choose another.
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { startServer } from '../../server/app.mjs';
import { packagedResources } from './packaged-resources.mjs';
import { createChatGPTAccount } from './chatgpt-account.mjs';
import { registerSharedAnnotationRoutes } from './shared-annotations.mjs';

const { values } = parseArgs({
  options: {
    token: { type: 'string' },
    'data-dir': { type: 'string' },
    'engines-dir': { type: 'string' },
    'uv-cache-dir': { type: 'string' },
  },
});

if (!values.token || values.token.length < 32)
  throw Error('--token of at least 32 characters is required');
if (!values['data-dir']) throw Error('--data-dir is required');

const enginesRoot =
  values['engines-dir'] || process.env.PMR_ENGINES_DIR || join(values['data-dir'], 'engines');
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

// The app writes `PMR_KEY <base64>` first on standard input: the key the ChatGPT Subscription
// account file is encrypted with (16 bytes for Electron's file, 32 for a checkout's own). Without it (an older app, a test) the account cannot be saved.
const storageKey = new Promise((resolve) => {
  let text = '';
  const timer = setTimeout(() => finish(null), 120000);
  function finish(key) {
    clearTimeout(timer);
    process.stdin.off('data', read);
    resolve(key);
  }
  function read(chunk) {
    text += chunk;
    const end = text.indexOf('\n');
    if (end < 0) return;
    const line = text.slice(0, end).trim();
    finish(line.startsWith('PMR_KEY ') ? Buffer.from(line.slice(8), 'base64') : null);
  }
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', read);
});
const account = storageKey.then((key) =>
  createChatGPTAccount({ path: join(values['data-dir'], 'chatgpt-subscription.enc'), key }),
);
const later =
  (method) =>
  async (...args) =>
    (await account)[method](...args);
const chatGPTAccount = Object.fromEntries(
  ['status', 'signIn', 'cancel', 'select', 'signOut', 'models'].map((name) => [name, later(name)]),
);
const chatGPTSubscription = {
  status: async () => (await account).service.status(),
  complete: async (...args) => (await account).service.complete(...args),
};

const backend = await startServer({
  chatGPTAccount,
  chatGPTSubscription,
  port: 0,
  development: false,
  token: values.token,
  cacheDir: join(values['data-dir'], 'translations'),
  registerRoutes: (app) => registerSharedAnnotationRoutes(app, { root: values['data-dir'] }),
  enginesRoot,
  uvCacheDir,
  appVersion: 'nsh-pilot',
  pythonResourcesPath: packagedResources,
});

process.stdout.write(`PMR_READY ${JSON.stringify({ origin: backend.origin })}\n`);

process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
process.stdin.on('close', () => process.exit(0));
