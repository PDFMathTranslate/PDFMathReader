import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);

const ENGINES = {
  uv: { available: true, version: 'uv 0.9.1' },
  engines: [
    { id: 'pdf_inspector', installed: true, available: true, version: '1.25.2' },
    { id: 'pdf_math_fast', installed: true, available: true, version: '1.0.0' },
    { id: 'pdf_math_precise', installed: false, available: false },
  ],
};

function backend(enabled: boolean[]) {
  return {
    [`GET ${ORIGIN}/api/engines`]: { body: ENGINES },
    [`POST ${ORIGIN}/api/developer/enabled`]: (request: { body?: string | null }) => {
      const value = JSON.parse(request.body ?? '{}').enabled as boolean;
      enabled.push(value);
      return { body: { enabled: value } };
    },
    [`GET ${ORIGIN}/api/developer/snapshot`]: {
      body: {
        schemaVersion: 1,
        enabled: true,
        events: [
          {
            id: 1,
            time: '2026-12-18T08:00:00.000Z',
            kind: 'spawn',
            kernel: 'pdf_math_fast',
            pid: 4242,
            message: 'python -m pdf2zh',
          },
          {
            id: 2,
            time: '2026-12-18T08:00:01.000Z',
            kind: 'stderr',
            kernel: 'pdf_math_fast',
            pid: 4242,
            message: 'Loading layout model',
          },
        ],
        tasks: [
          {
            id: 'math-1',
            kind: 'math-page',
            kernel: 'pdf_math_fast',
            status: 'running',
            page: 3,
            progress: 0.4,
          },
        ],
        queues: [],
        processes: [
          {
            pid: 4242,
            role: 'kernel',
            name: 'python',
            kernel: 'pdf_math_fast',
            cpuPercent: 12.5,
            rssBytes: 104857600,
          },
        ],
        processesStatus: { available: true },
      },
    },
  };
}

async function openHarness(
  enabled: boolean[] = [],
  options: { preferences?: object; modules?: Record<string, unknown> } = {},
) {
  return open('./developer-harness.tsx', {
    storage: {
      backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }),
      ...(options.preferences ? { preferences: JSON.stringify(options.preferences) } : {}),
    },
    network: backend(enabled) as never,
    modules: {
      'pdf-native': {
        'Diagnostics.appPid': 100,
        'Diagnostics.processes': [[100, 50 * 1048576, 1e9]],
        'Diagnostics.systemMemory': [16 * 1073741824, 4 * 1073741824],
        ...options.modules,
      },
    },
    locale: 'en-US',
    platform: 'macos',
  });
}

test('Developer mode opens the developer console with the backend’s diagnostics; closing it turns the mode off', async () => {
  const enabled: boolean[] = [];
  const app = await openHarness(enabled);
  await app.press('id:gear');
  await app.waitFor('id:settings-panel');
  await app.press('id:settings-category-kernel');
  await app.waitFor('id:developer-mode');
  expect(app.texts()).toContain('Live diagnostics for this session');
  expect(app.shows('id:developer-open-window')).toBe(false);
  await app.press('id:setting-developer-mode');
  await app.waitUntil(() => app.window('developer').state()?.visible === true);
  expect(enabled).toEqual([true]);
  expect(app.window('developer').state()?.contentBounds.size).toEqual({ width: 1120, height: 790 });
  await app.waitFor('text:Loading layout model');
  expect(app.texts()).toContain('Developer console');
  expect(app.texts()).toContain('16.0 GB');
  expect(app.texts()).toContain('4.00 GB');
  expect(app.texts()).toContain('python · pdf_math_fast');
  expect(app.texts()).toContain('math-page');
  expect(app.texts()).toContain('40%');
  await app.press('id:developer-tab-commands');
  await app.waitFor('text:python -m pdf2zh');
  expect(app.shows('text:Loading layout model')).toBe(false);
  await app.press('id:developer-pause');
  await app.waitFor('text:Sampling is paused');
  expect(app.shows('id:developer-open-window')).toBe(true);
  await app.window('developer').pressClose();
  await app.waitUntil(() => enabled.length === 2);
  expect(enabled).toEqual([true, false]);
  expect(app.shows('id:developer-open-window')).toBe(false);
});

test('Debug installation guide… simulates a failure at the uv step and an installation', async () => {
  const app = await openHarness();
  await app.press('id:gear');
  await app.waitFor('id:settings-panel');
  await app.press('id:settings-category-kernel');
  await app.press('id:developer-install-guide');
  await app.waitFor('id:install-guide-debug');
  expect(app.texts()).toContain('Simulated setup. No software is downloaded or installed.');
  await app.press('id:install-guide-failed');
  await app.press('id:install-guide-debug-panel >> id:kernel-install-start');
  await app.waitFor('text:Simulated download failure. Retry this step.', { timeout: 3000 });
  await app.press('id:install-guide-pending');
  expect(app.shows('text:Simulated download failure. Retry this step.')).toBe(false);
  await app.press('id:install-guide-debug-panel >> id:kernel-install-start');
  await app.waitUntil(() => app.texts().filter((text) => text === 'Complete').length === 4, {
    timeout: 4000,
  });
  await app.press('id:install-guide-close');
  expect(app.shows('id:install-guide-debug')).toBe(false);
});

test('the toolbar kernel picker offers every kernel; a missing one reports Electron’s failure', async () => {
  const app = await openHarness([], {
    preferences: { showKernelToolbarShortcut: true, engine: 'pdf_math_precise' },
  });
  await app.waitFor('id:kernel-error-toggle');
  await app.press('id:toolbar-kernel');
  for (const name of ['Ultra fast', 'Fast', 'Precise'])
    expect(app.accessibility(`text:${name} >> nth=1`)?.disabled ?? false).toBe(false);
});

test('the system’s Reduce transparency makes the surfaces opaque and Increase contrast turns off the glass', async () => {
  const off = await openHarness([], {
    modules: { 'AppShell.systemDisplayAccessibility': [false, false] },
  });
  await off.waitFor('text:reduced=false glass=true sidebar=rgba(237,236,235,0.72)');
  const contrast = await openHarness([], {
    modules: { 'AppShell.systemDisplayAccessibility': [false, true] },
  });
  await contrast.waitFor('text:reduced=false glass=false sidebar=rgba(237,236,235,0.72)');
  const reduced = await openHarness([], {
    modules: { 'AppShell.systemDisplayAccessibility': [true, false] },
  });
  await reduced.waitFor('text:reduced=true glass=false sidebar=#edeceb');
});
