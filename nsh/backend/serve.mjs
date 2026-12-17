// Starts PDFMathReader's existing Node backend for the NSH client: headless
// (no Vite, no Electron), on a free 127.0.0.1 port, behind a per-launch token.
// Prints one `PMR_READY {"origin":…}` line once it listens and exits when its
// standard input closes, which happens when the NSH app goes away.
import { join } from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { startServer } from '../../server/index.mjs';

const { values } = parseArgs({
  options: {
    token: { type: 'string' },
    'data-dir': { type: 'string' },
  },
});

if (!values.token || values.token.length < 32)
  throw Error('--token of at least 32 characters is required');
if (!values['data-dir']) throw Error('--data-dir is required');

const backend = await startServer({
  port: 0,
  development: false,
  token: values.token,
  cacheDir: join(values['data-dir'], 'translations'),
  appVersion: 'nsh-pilot',
});

process.stdout.write(`PMR_READY ${JSON.stringify({ origin: backend.origin })}\n`);

process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
process.stdin.on('close', () => process.exit(0));
