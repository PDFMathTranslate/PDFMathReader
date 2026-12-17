import process from 'process';
import { mount, signal, Text, View } from 'nsh';
import { Window } from 'nsh/desktop';
import { errorMessage } from '../src/backend';
import {
  companionConnections,
  companionState,
  setCompanionSharing,
  useCompanionDirectory,
} from '../src/companion/companion';

const shown = signal<string[]>([]);
const done = signal(false);
const push = (line: string) => shown.update((list) => [...list, line]);

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function limited<T>(name: string, ms: number, stage: Promise<T>): Promise<T> {
  return Promise.race([
    stage,
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${name} timed out`)), ms)),
  ]);
}

/** Kernel sharing for real: `backend/companion.mjs` shares the kernels on port 8891, a device
 * reaches the health route with the pairing code, shows among the connected devices, and
 * sharing goes off again. Results are lines for `aids-companion.test.tsx`; it needs a host that
 * starts processes and a live network (`nsh test tests/aids-companion.test.tsx --target macos`).
 * The directory is the same on every run, as the app's is: the first health request compiles the
 * Apple Translation helper with `swiftc` into its `native` folder (about 20 s), later ones reuse it. */
async function probe(): Promise<void> {
  if (!process.dataDir) {
    push('skipped:the headless host starts no processes; run with --target macos');
    done.set(true);
    return;
  }
  useCompanionDirectory('/tmp/pmr-companion');
  try {
    const on = await limited('share', 90000, setCompanionSharing(true));
    const port = /:(\d+)$/.exec(on.addresses[0] ?? '')?.[1] ?? '';
    push(
      `share:${on.enabled}:${on.running}:${/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(on.pairingCode)}:${port}:${on.error}`,
    );
    const health = await fetch(`http://127.0.0.1:${port}/companion/v1/health`, {
      headers: {
        Authorization: `Bearer ${on.pairingCode}`,
        'X-PDFMathReader-Device-Name': 'Test iPad',
      },
    });
    const body = (await health.json()) as { status?: string; app?: string };
    const wrong = await fetch(`http://127.0.0.1:${port}/companion/v1/health`, {
      headers: { Authorization: 'Bearer AAAA-AAAA' },
    });
    push(`health:${body.status}:${body.app}:${wrong.status}`);
    for (let tries = 0; tries < 150; tries++) {
      if (companionConnections().some((device) => device.name === 'Test iPad')) break;
      await wait(100);
    }
    const device = companionConnections().find((entry) => entry.name === 'Test iPad');
    push(`device:${device?.name ?? 'none'}:${device?.address ?? ''}`);
    const off = await limited('unshare', 30000, setCompanionSharing(false));
    push(`unshare:${off.enabled}:${off.running}:${companionConnections().length}`);
  } catch (error) {
    push(`share-error:${errorMessage(error)}:${JSON.stringify(companionState())}`);
  }
  done.set(true);
}

void probe();

mount(() => (
  <Window id="main" title="Kernel sharing" defaultSize={{ width: 640, height: 300 }}>
    <View
      testID={done() ? 'companion-ready' : 'companion-running'}
      style={{ flex: 1, padding: 16, gap: 4 }}
    >
      <Each of={shown()}>{(line) => <Text>{line()}</Text>}</Each>
    </View>
  </Window>
));
