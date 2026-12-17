import process from 'process';
import { mount, signal, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { Pdf } from 'pdf-native';
import { backendState, errorMessage, startBackend } from '../src/backend';
import { checkRemoteKernel } from '../src/remote/remoteKernel';
import { sampleEpub } from './aids-epub';

void startBackend();

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function until<T>(read: () => T, timeoutMs: number): Promise<T> {
  const start = Date.now();
  for (;;) {
    const value = read();
    if (value || Date.now() - start > timeoutMs) return value;
    await wait(100);
  }
}

/** EPUB import through the native module and the remote kernel's health check through the
 * backend (stubbed by the test), their results shown as lines for `aids-devices.test.tsx`.
 * Kernel sharing needs a data directory, which only the app has: `.shots/aids-companion-steps.txt`. */
const shown = signal<string[]>([]);
const done = signal(false);

/** Runs `stage`, giving up after `ms` so a hung stage names itself. */
function limited<T>(name: string, ms: number, stage: Promise<T>): Promise<T> {
  return Promise.race([
    stage,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${name} timed out`)), ms)),
  ]);
}

async function probe(): Promise<void> {
  Pdf.configure(process.dataDir, process.cacheDir);
  const lines = {
    push: (...entries: string[]) => shown.update((list) => [...list, ...entries]),
  };
  try {
    const book = await limited(
      'epub',
      60000,
      Pdf.importEpubBytes('Donor Pools.epub', sampleEpub()),
    );
    const again = await Pdf.importEpubBytes('Donor Pools.epub', sampleEpub());
    const first = await Pdf.pageText(book.id, 0);
    const last = await Pdf.pageText(book.id, book.pages.length - 1);
    const outline = await Pdf.outline(book.id);
    lines.push(
      `epub-title:${book.title}`,
      `epub-pages:${book.pages.length > 2}:${Math.round(book.pages[0].width)}x${Math.round(book.pages[0].height)}`,
      `epub-same:${again.id === book.id}`,
      `epub-text:${first.text.includes('Weighting Donors')}:${last.text.includes('Placebo tests')}`,
      `epub-outline:${outline.map((item) => `${item.label}@${item.page === book.pages.length - 1}`).join('|')}`,
    );
  } catch (error) {
    lines.push(`epub-error:${errorMessage(error)}`);
  }
  try {
    await until(() => backendState().status === 'ready', 30000);
    const invalid = await checkRemoteKernel('ftp://example.com');
    const closed = await checkRemoteKernel('http://10.0.0.9:8890');
    const up = await checkRemoteKernel('http://10.0.0.2:8890');
    const state = backendState();
    lines.push(
      `remote:${invalid.status}:${closed.status}:${up.status === 'connected' ? up.version : up.status}`,
      `backend:${state.status}${state.status === 'failed' ? `:${state.message}` : ''}`,
    );
  } catch (error) {
    lines.push(`remote-error:${errorMessage(error)}`);
  }
  done.set(true);
}

void probe();

mount(() => (
  <Window id="main" title="Devices" defaultSize={{ width: 640, height: 420 }}>
    <View
      testID={done() ? 'devices-ready' : 'devices-running'}
      style={{ flex: 1, padding: 16, gap: 4 }}
    >
      <Each of={shown()}>{(line) => <Text>{line()}</Text>}</Each>
    </View>
  </Window>
));
