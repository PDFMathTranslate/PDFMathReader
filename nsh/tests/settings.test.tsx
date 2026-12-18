import { describe, expect, open, test } from 'nsh/test';
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/settings/preferences';
import { keystrokeOf } from '../src/settings/shortcuts';
import { userDataMock } from './user-data';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000001';

interface TranslateRequest {
  text: string;
  language: string;
  sourceLanguage?: string;
  translationService?: { id: string; values?: Record<string, string> };
  reuseTranslations?: boolean;
  concurrency?: number;
  cacheOnly: boolean;
}

function backend(requests: TranslateRequest[]) {
  return {
    [`POST ${ORIGIN}/api/documents`]: () => ({ status: 201, body: { id: DOCUMENT_ID } }),
    [`POST ${ORIGIN}/api/layout`]: () => ({
      body: {
        paragraphs: [
          {
            id: 0,
            text: 'Body text',
            x: 72,
            y: 100,
            width: 400,
            height: 40,
            fontSize: 10,
            bold: false,
          },
        ],
      },
    }),
    [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as TranslateRequest;
      requests.push(body);
      if (body.cacheOnly) return { status: 204, body: '' };
      const service = body.translationService?.id ?? 'none';
      return { body: { translation: `[${body.language}/${service}] ${body.text}` } };
    },
  };
}

/** A stand-in for the macOS Keychain: the secrets by account. */
type Keychain = Map<string, string>;

/** The account names `keychain.rs` takes (`valid_account`). */
function checkAccount(account: string): void {
  if (!/^[A-Za-z0-9._:-]{1,64}$/.test(account))
    throw new Error(`Invalid keychain account "${account}".`);
}

async function openHarness(
  requests: TranslateRequest[],
  storage: Record<string, string> = {},
  keychain: Keychain = new Map(),
  routes: Record<string, unknown> = {},
  files: Record<string, string> = {},
) {
  const userData = userDataMock(files);
  const app = await open('./settings-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }), ...storage },
    network: { ...backend(requests), ...routes } as never,
    modules: {
      'pdf-native': {
        'Pdf.documentBytes': () => new Uint8Array([37, 80, 68, 70]),
        'Keychain.get': async (account: string) => {
          checkAccount(account);
          await new Promise((done) => setTimeout(done, 50));
          return keychain.get(account) ?? null;
        },
        'Keychain.set': (account: string, secret: string) => {
          checkAccount(account);
          if (secret) keychain.set(account, secret);
          else keychain.delete(account);
        },
        'Keychain.delete': (account: string) => void keychain.delete(account),
        'UserData.read': userData.read,
        'UserData.write': userData.write,
        'UserData.modified': userData.modified,
        'UserData.electronRunning': userData.electronRunning,
        'Credentials.load': async () => null,
        'Credentials.accountKey': async () => null,
      },
    },
    locale: 'en-US',
    platform: 'macos',
    width: 1280,
    height: 860,
  });
  (app as typeof app & { userData: ReturnType<typeof userDataMock> }).userData = userData;
  return app;
}

function saved(app: { storage(): Record<string, string> }) {
  return JSON.parse(app.storage().preferences ?? '{}') as Record<string, unknown>;
}

/** Electron's settings file as the app left it. */
function sharedFile(app: unknown): Record<string, unknown> {
  const { files } = (app as { userData: ReturnType<typeof userDataMock> }).userData;
  return JSON.parse((files.get('reader-preferences.json') as string | undefined) ?? '{}');
}

describe('preferences', () => {
  test('unknown or unsupported values fall back to the defaults', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences({ engine: 'pdf_math_precise' }).engine).toBe('pdf_math_precise');
    const parsed = parsePreferences({
      engine: 'pdf_math_unknown',
      service: 'unknown-service',
      targetLanguage: 'Klingon',
      sourceLanguage: 'German',
      translationMode: 'everything',
      interactionMode: 'side-by-side',
      pageConcurrency: 40,
      concurrency: 4,
      appearance: 'dark',
    });
    expect(parsed.engine).toBe('pdf_inspector');
    expect(parsed.service).toBe('auto');
    expect(parsed.targetLanguage).toBe('Simplified Chinese');
    expect(parsed.sourceLanguage).toBe('German');
    expect(parsed.translationMode).toBe('reading-ahead');
    expect(parsed.interactionMode).toBe('reading');
    expect(parsed.pageConcurrency).toBe(2);
    expect(parsed.concurrency).toBe(4);
    expect(parsed.appearance).toBe('dark');
  });
});

describe('panel', () => {
  test('the gear, the window’s close button, Escape and ⌘, open and close its window', async () => {
    const app = await openHarness([]);
    expect(app.shows('id:settings-panel')).toBe(false);
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    expect(app.texts()).toContain('General');
    expect(app.texts()).toContain('Providers');
    expect(app.window('settings').state()?.contentBounds.size).toEqual({ width: 920, height: 780 });
    await app.window('settings').pressClose();
    await app.waitFor('id:settings-panel', { state: 'gone' });
    await app.keyboard.press('mod+,');
    await app.waitFor('id:settings-panel');
    await app.keyboard.press('escape');
    await app.waitFor('id:settings-panel', { state: 'gone' });
    await app.keyboard.press('mod+,');
    await app.waitFor('id:settings-panel');
    await app.keyboard.press('mod+,');
    await app.waitFor('id:settings-panel', { state: 'gone' });
  });

  test('categories switch the page; a service that is not set up cannot be used', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    expect(app.accessibility('id:setting-engine-pdf_inspector')?.checked).toBe('true');
    await app.press('id:settings-category-providers');
    expect(app.accessibility('id:provider-auto')?.checked).toBe('true');
    await app.press('id:provider-chatgpt-subscription');
    expect(app.enabled('id:provider-use')).toBe(false);
    await app.press('id:settings-category-appearance');
    await app.press('id:setting-appearance-dark');
    expect(saved(app).appearance).toBe('dark');
  });
  test('Liquid Glass sits under Appearance › Interface, Reduce motion and transparency under Performance', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-appearance');
    expect(app.texts()).toContain('Style');
    expect(app.accessibility('id:setting-liquid-glass')?.checked).toBe('true');
    await app.press('id:setting-liquid-glass');
    expect(saved(app).interfaceStyle).toBe('default');
    await app.press('id:settings-category-performance');
    expect(app.shows('id:setting-liquid-glass')).toBe(false);
    expect(app.accessibility('id:setting-reduce-transparency')?.checked).toBe('false');
    await app.press('id:setting-reduce-transparency');
    expect(saved(app).reduceTransparency).toBe(true);
    await app.press('id:setting-reduce-motion');
    expect(saved(app).reduceMotion).toBe(true);
  });
});

describe('kernels', () => {
  test('any kernel can be chosen; one that is not installed shows the install guide', async () => {
    const fast = { id: 'pdf_math_fast', label: 'Fast', installed: false, available: false };
    const precise = {
      id: 'pdf_math_precise',
      label: 'Precise',
      installed: true,
      available: true,
      version: '2.1.0',
    };
    const installs: string[] = [];
    const app = await openHarness([], {}, new Map(), {
      [`GET ${ORIGIN}/api/engines`]: () => ({
        body: {
          uv: { available: true, version: 'uv 0.9.1 (abcdef 2026-01-01)' },
          engines: [fast, precise],
        },
      }),
      [`POST ${ORIGIN}/api/engines/pdf_math_fast/install`]: () => {
        installs.push('pdf_math_fast');
        Object.assign(fast, { installed: true, available: true, version: '1.0.0' });
        return { body: fast };
      },
    });
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    expect(app.shows('id:kernel-install-guide')).toBe(false);
    expect(app.texts()).toContain('uv 0.9.1 (cdef)');

    await app.press('id:setting-engine-pdf_math_precise');
    expect(saved(app).engine).toBe('pdf_math_precise');
    await app.waitUntil(() => app.texts().includes('2.1.0'));
    expect(app.shows('id:kernel-install-guide')).toBe(false);

    await app.press('id:setting-engine-pdf_math_fast');
    expect(saved(app).engine).toBe('pdf_math_fast');
    expect(app.texts()).toContain('—');
    expect(app.shows('id:kernel-install-guide')).toBe(true);
    await app.press('id:kernel-install-start');
    await app.waitUntil(() => app.texts().includes('1.0.0'));
    expect(installs).toEqual(['pdf_math_fast']);
    expect(app.shows('id:kernel-install-guide')).toBe(false);
  });

  test('a failed install shows why, and can be retried', async () => {
    const fast = { id: 'pdf_math_fast', label: 'Fast', installed: false, available: false };
    let attempts = 0;
    const app = await openHarness([], {}, new Map(), {
      [`GET ${ORIGIN}/api/engines`]: () => ({ body: { uv: { available: true }, engines: [fast] } }),
      [`POST ${ORIGIN}/api/engines/pdf_math_fast/install`]: () => {
        attempts += 1;
        return { status: 500, body: { error: 'No space left' } };
      },
    });
    await app.press('id:gear');
    await app.press('id:setting-engine-pdf_math_fast');
    await app.press('id:kernel-install-start');
    await app.waitFor('id:kernel-install-error');
    expect(app.texts()).toContain('No space left');
    expect(app.texts()).toContain('Retry this step');
    await app.press('id:kernel-install-start');
    await app.waitUntil(() => attempts === 2);
  });
});

describe('translation settings', () => {
  test('requests carry the saved languages and service, which survive a relaunch', async () => {
    const requests: TranslateRequest[] = [];
    const keychain: Keychain = new Map();
    const app = await openHarness(
      requests,
      {
        preferences: JSON.stringify({
          sourceLanguage: 'German',
          targetLanguage: 'Japanese',
          service: 'openai',
          openai: { key: 'sk-test', model: 'gpt-test', baseUrl: '' },
          reuseTranslations: true,
          concurrency: 3,
        }),
      },
      keychain,
    );
    await app.waitUntil(() => app.texts().includes('[Japanese/openai] Body text'));
    const sent = requests.find((request) => !request.cacheOnly)!;
    expect(sent.language).toBe('Japanese');
    expect(sent.sourceLanguage).toBe('German');
    expect(sent.translationService).toEqual({
      id: 'openai',
      values: { key: 'sk-test', model: 'gpt-test' },
    });
    expect(sent.reuseTranslations).toBe(true);
    expect(sent.concurrency).toBe(3);
    expect(keychain.get('openai-api-key')).toBe('sk-test');
    expect((saved(app).openai as { key: string }).key).toBe('');
    expect((saved(app).openai as { model: string }).model).toBe('gpt-test');
    const file = sharedFile(app);
    expect(file.language).toBe('Japanese');
    expect(JSON.stringify(file)).not.toContain('sk-test');
    await app.press('id:gear');
    await app.press('id:settings-category-translation');
    expect(app.texts()).toContain('Japanese');
    expect(app.texts()).toContain('German');
  });

  test('an earlier build’s saved target language still applies', async () => {
    const requests: TranslateRequest[] = [];
    const app = await openHarness(requests, { targetLanguage: 'Korean' });
    await app.waitUntil(() => app.texts().includes('[Korean/auto] Body text'));
  });

  test('changing the target language or the service translates again and is saved', async () => {
    const requests: TranslateRequest[] = [];
    const keychain: Keychain = new Map();
    const app = await openHarness(requests, {}, keychain);
    await app.waitUntil(() => app.texts().includes('[Simplified Chinese/auto] Body text'));
    await app.press('id:gear');
    await app.press('id:settings-category-translation');
    await app.press('id:setting-target-language');
    await app.press('text:French');
    await app.waitUntil(() => app.texts().includes('[French/auto] Body text'));
    expect(app.texts()).not.toContain('[Simplified Chinese/auto] Body text');
    expect(saved(app).targetLanguage).toBe('French');
    await app.press('id:settings-category-providers');
    await app.press('id:provider-siliconflow-free');
    await app.press('id:provider-use');
    await app.waitUntil(() => app.texts().includes('[French/siliconflow-free] Body text'));
    expect(saved(app).service).toBe('siliconflow-free');
    await app.press('id:provider-openai');
    await app.press('id:provider-use');
    await app.type('id:setting-openai-key', 'sk-new');
    await app.submit('id:setting-openai-key');
    await app.waitUntil(() => keychain.get('openai-api-key') === 'sk-new');
    expect((saved(app).openai as { key: string }).key).toBe('');
    expect(app.texts()).toContain('The API key is kept in the macOS Keychain.');
    await app.type('id:setting-openai-model', 'gpt-x');
    await app.submit('id:setting-openai-model');
    await app.waitUntil(() =>
      requests.some(
        (request) => !request.cacheOnly && request.translationService?.values?.model === 'gpt-x',
      ),
    );
    const sent = requests.filter((request) => !request.cacheOnly).at(-1)!;
    expect(sent.translationService).toEqual({
      id: 'openai',
      values: { key: 'sk-new', model: 'gpt-x' },
    });
  });

  test('the parallelism and translation mode are saved', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-translation');
    await app.press('id:setting-reuse-translations');
    expect(saved(app).reuseTranslations).toBe(true);
    await app.press('id:setting-translation-mode');
    await app.press('text:Reduce translation requests');
    expect(saved(app).translationMode).toBe('reading');
    expect(app.texts()).toContain(
      'Automatically translate visible pages and prepare the next screen in your reading direction',
    );
  });
});

describe('keychain', () => {
  const OMLX = {
    service: 'openai',
    customService: 'custom-6497bce3d691',
    kernelServices: { pdf_inspector: 'custom-6497bce3d691' },
    customServices: [
      {
        id: 'custom-6497bce3d691',
        name: 'oMLX',
        baseUrl: 'http://127.0.0.1:7314/v1',
        model: 'local-model',
      },
    ],
  };

  test('after a relaunch every request carries the custom service’s key', async () => {
    const requests: TranslateRequest[] = [];
    const app = await openHarness(
      requests,
      { preferences: JSON.stringify(OMLX) },
      new Map([['custom-service:custom-6497bce3d691', 'sk-local']]),
    );
    await app.waitUntil(() => requests.some((request) => !request.cacheOnly));
    for (const request of requests)
      expect(request.translationService).toEqual({
        id: 'custom-6497bce3d691',
        values: { key: 'sk-local', model: 'local-model', base_url: 'http://127.0.0.1:7314/v1' },
      });
  });

  test('a page that failed without a key is translated once the key is entered', async () => {
    const requests: TranslateRequest[] = [];
    const app = await openHarness(
      requests,
      { preferences: JSON.stringify({ service: 'openai', openAIKeysPerKernel: true }) },
      new Map(),
      {
        [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
          const body = JSON.parse(request.body ?? '{}') as TranslateRequest;
          requests.push(body);
          if (body.cacheOnly) return { status: 204, body: '' };
          return body.translationService?.values?.key
            ? { body: { translation: `Translated ${body.text}` } }
            : { status: 502, body: { error: 'API key and model are required' } };
        },
      },
    );
    await app.waitUntil(() => requests.some((request) => !request.cacheOnly));
    expect(app.texts()).not.toContain('Translated Body text');
    await app.press('id:gear');
    await app.press('id:settings-category-providers');
    await app.type('id:setting-openai-key', 'sk-late');
    await app.submit('id:setting-openai-key');
    await app.waitUntil(() => app.texts().includes('Translated Body text'));
  });

  test('a key already in the Keychain is used, and a stored one does not replace it', async () => {
    const requests: TranslateRequest[] = [];
    const keychain: Keychain = new Map([['openai-api-key', 'sk-kept']]);
    const app = await openHarness(
      requests,
      { preferences: JSON.stringify({ service: 'openai', openai: { key: 'sk-old' } }) },
      keychain,
    );
    await app.waitUntil(() => requests.some((request) => !request.cacheOnly));
    const sent = requests.find((request) => !request.cacheOnly)!;
    expect(sent.translationService).toEqual({ id: 'openai', values: { key: 'sk-kept' } });
    expect(keychain.get('openai-api-key')).toBe('sk-kept');
    expect((saved(app).openai as { key: string }).key).toBe('');
    expect(JSON.stringify(sharedFile(app))).not.toContain('sk-old');
  });
});

describe('interface', () => {
  test('the interface language starts in English, as Electron, or is the one chosen', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-appearance');
    expect(app.texts()).toContain('English');
    expect(app.texts()).not.toContain('System language');
    await app.press('id:setting-interface-language');
    await app.press('text:简体中文');
    await app.waitFor('text:外观');
    expect(saved(app).interfaceLanguage).toBe('zh-CN');
    expect(app.texts()).toContain('界面');
    await app.press('id:setting-interface-language');
    await app.press('text:English');
    await app.waitFor('text:Appearance');
    expect(saved(app).interfaceLanguage).toBe('en');
  });

  test('the shortcuts page lists the menus’ shortcuts', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-shortcuts');
    await app.waitFor('text:Keyboard Shortcuts');
    expect(app.texts()).toContain('New Tab');
    expect(app.texts()).toContain('⌘T');
    expect(app.texts()).toContain('⇧⌘T');
    expect(app.texts()).toContain('Fit Width');
    expect(app.texts()).toContain('Fit Height');
    expect(app.texts()).toContain('⌘9');
    expect(app.texts()).not.toContain('⌘1 – ⌘8');
  });
});

describe('Electron’s categories', () => {
  const general = (app: { storage(): Record<string, string> }) =>
    (saved(app).general ?? {}) as Record<string, unknown>;

  test('lists the nine categories in Electron’s order', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    const order = [
      'general',
      'appearance',
      'translation',
      'providers',
      'shortcuts',
      'kernel',
      'performance',
      'experimental',
      'about',
    ];
    const ys = order.map((id) => app.layout(`id:settings-category-${id}`)!.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(app.texts()).toContain('Advanced Settings');
    expect(app.texts()).toContain('Experimental Features');
    expect(app.texts()).toContain('Performance');
  });

  test('the search finds a setting and opens its category', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.type('id:settings-search', 'glass');
    await app.waitFor('id:settings-result-appearance-Liquid Glass');
    expect(app.shows('id:settings-category-about')).toBe(false);
    await app.press('id:settings-result-appearance-Liquid Glass');
    await app.waitFor('id:setting-liquid-glass');
    expect(app.value('id:settings-search') ?? '').toBe('');
    await app.type('id:settings-search', 'zzzz');
    await app.waitFor('id:settings-search-empty');
  });

  test('General has Reading behavior and Document processing, saved', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.waitFor('id:force-smooth-scrolling');
    expect(app.texts()).toContain('Reading behavior');
    expect(app.texts()).toContain('Document processing');
    await app.press('id:force-smooth-scrolling');
    await app.waitUntil(() => saved(app).forceSmoothScrolling === true);
    await app.waitFor('id:smooth-scrolling-mouse-only');
    await app.press('id:default-page-crop');
    await app.waitUntil(() => saved(app).defaultPageCropEnabled === true);
  });

  test('rows sit on the pages Electron shows them on', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.waitFor('id:restore-documents');
    for (const id of ['auto-hide-header', 'setting-skip-references', 'epub-support'])
      expect(app.shows(`id:${id}`)).toBe(true);
    expect(app.shows('id:setting-paragraph-boundaries')).toBe(false);
    expect(app.shows('id:aids-ultra-fast-serif')).toBe(false);
    expect(app.accessibility('id:default-page-crop-x')?.disabled).toBeTruthy();
    await app.press('id:settings-category-translation');
    expect(app.shows('id:setting-skip-references')).toBe(false);
    expect(app.shows('id:setting-document-language')).toBe(false);
    await app.press('id:settings-category-experimental');
    await app.waitFor('id:setting-document-language');
    expect(app.shows('id:setting-typesafe-token')).toBe(true);
    expect(app.shows('id:setting-paragraph-continuation')).toBe(true);
    expect(app.shows('id:epub-support')).toBe(false);
    await app.press('id:settings-category-kernel');
    await app.waitFor('id:aids-ultra-fast-serif');
  });

  test('Performance shows the backend’s cache, and clears it', async () => {
    let cleared = 0;
    const app = await openHarness([], {}, new Map(), {
      [`GET ${ORIGIN}/api/cache`]: () => ({
        body: {
          bytes: cleared ? 0 : 3 * 1024 * 1024,
          limitMB: 1024,
          documents: cleared ? [] : [{ id: 'abcdef0123456789', name: 'paper.pdf', bytes: 2048 }],
        },
      }),
      [`POST ${ORIGIN}/api/cache/clear`]: () => {
        cleared += 1;
        return { body: { bytes: 0, limitMB: 1024 } };
      },
    });
    await app.press('id:gear');
    await app.press('id:settings-category-performance');
    await app.waitUntil(() => app.texts().includes('3.0 MB of 1 GB used'));
    expect(app.texts()).toContain('paper.pdf');
    await app.press('id:cache-clear');
    await app.waitUntil(() => app.texts().includes('Cache cleared'));
    expect(cleared).toBe(1);
    expect(app.texts()).toContain('No document caches');
  });

  test('Advanced has the mode settings and the kernel maintenance, About the versions and dependencies', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-kernel');
    await app.waitFor('id:kernel-bundled');
    expect(app.texts()).toContain('Mode settings');
    expect(app.texts()).toContain('Developer options');
    await app.press('id:settings-category-about');
    await app.waitFor('id:about-app-version');
    expect(app.texts()).toContain('0.1.0');
    expect(app.texts()).toContain('Dependencies');
    expect(app.shows('id:about-update-status')).toBe(true);
  });

  test('Experimental holds the magic zoom for recents', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-experimental');
    await app.press('id:setting-recent-magic-zoom');
    expect(general(app).recentMagicZoomEnabled).toBe(true);
  });

  test('a shortcut field records on a press; a changed one shows and restores its default', async () => {
    const preferences = { shortcutBindings: { 'new-tab': 'Command+Shift+Y' } };
    const app = await openHarness([], { preferences: JSON.stringify(preferences) });
    await app.press('id:gear');
    await app.press('id:settings-category-shortcuts');
    await app.waitFor('id:shortcut-new-tab');
    expect(app.texts()).toContain('⇧⌘Y');
    await app.press('id:shortcut-new-tab');
    expect(app.accessibility('id:shortcut-new-tab')?.selected).toBe(true);
    expect(app.texts()).toContain('Press shortcut…');
    await app.press('id:shortcut-new-tab');
    expect(app.accessibility('id:shortcut-new-tab')?.selected).toBe(false);
    await app.press('id:shortcut-reset-new-tab');
    expect(app.texts()).toContain('⌘T');
  });

  test('keystrokes are read by physical key', () => {
    const mods = { control: false, alt: false, shift: true, platform: true };
    expect(keystrokeOf({ key: 'Y', code: 'KeyY', modifiers: mods })).toBe('mod+shift+y');
    expect(keystrokeOf({ key: '!', code: 'Digit1', modifiers: mods })).toBe('mod+shift+1');
    expect(keystrokeOf({ key: 'Shift', code: 'ShiftLeft', modifiers: mods })).toBeNull();
  });

  test('Clear leaves a command without a key, saved as Electron keeps it', async () => {
    const app = await openHarness([], {});
    await app.press('id:gear');
    await app.press('id:settings-category-shortcuts');
    await app.press('id:shortcut-clear-new-tab');
    await app.waitUntil(() => app.texts().includes('Not assigned'));
    await app.waitUntil(() => !!sharedFile(app).shortcutBindings);
    expect(sharedFile(app).shortcutBindings).toEqual({ 'new-tab': null });
  });

  test('a default another command took is not restored until it is free', async () => {
    const preferences = { shortcutBindings: { 'new-tab': 'Command+Shift+Y', open: 'Command+T' } };
    const app = await openHarness([], { preferences: JSON.stringify(preferences) });
    await app.press('id:gear');
    await app.press('id:settings-category-shortcuts');
    await app.press('id:shortcut-reset-new-tab');
    expect(app.texts()).toContain('This shortcut is already in use. Open PDF…');
    expect(app.texts()).toContain('⇧⌘Y');
  });
});

describe('ChatGPT Subscription account', () => {
  test('signs in through the browser, shows the account and signs out', async () => {
    const account = { clientId: 'oaiapp_0123456789', email: 'reader@example.test', subject: 's' };
    const AUTH = 'https://auth.openai.com/api/accounts/authorize?state=stub';
    let phase: 'out' | 'pending' | 'in' = 'out';
    let polls = 0;
    const status = () => ({
      available: true,
      signedIn: phase === 'in',
      accounts: phase === 'in' ? [{ ...account, signedIn: true }] : [],
      activeClientId: phase === 'in' ? account.clientId : null,
      pending: phase === 'pending',
      storageAvailable: true,
      error: '',
      authUrl: phase === 'pending' ? AUTH : null,
      lastError: '',
    });
    const signOuts: string[] = [];
    const app = await openHarness([], {}, new Map(), {
      [`GET ${ORIGIN}/api/chatgpt-subscription/status`]: () => {
        if (phase === 'pending' && ++polls >= 2) phase = 'in';
        return { body: status() };
      },
      [`GET ${ORIGIN}/api/chatgpt-subscription/models`]: {
        body: [{ slug: 'gpt-test', display_name: 'GPT Test' }, { slug: 'gpt-test' }],
      },
      [`POST ${ORIGIN}/api/chatgpt-subscription/sign-in`]: () => {
        phase = 'pending';
        return { body: { ...status(), url: AUTH } };
      },
      [`POST ${ORIGIN}/api/chatgpt-subscription/sign-out`]: (request: { body?: string | null }) => {
        signOuts.push(JSON.parse(request.body ?? '{}').clientId);
        phase = 'out';
        return { body: status() };
      },
    });
    await app.press('id:gear');
    await app.press('id:settings-category-experimental');
    await app.waitFor('id:chatgpt-subscription-sign-in');
    expect(app.texts()).toContain('Not signed in');
    await app.press('id:chatgpt-subscription-sign-in');
    await app.waitUntil(() => app.openedUrls().includes(AUTH));
    await app.waitUntil(() => app.texts().includes('Signed in'), { timeout: 6000 });
    expect(app.texts()).toContain('reader@example.test · …23456789');
    await app.press('id:settings-category-providers');
    await app.press('id:provider-chatgpt-subscription');
    expect(app.enabled('id:provider-use')).toBe(false);
    await app.press('id:setting-chatgpt-model');
    await app.press('text:GPT Test');
    await app.waitUntil(() => app.enabled('id:provider-use'));
    await app.press('id:provider-use');
    await app.waitUntil(() => saved(app).service === 'chatgpt-subscription');
    expect(saved(app).chatGPTModel).toBe('gpt-test');
    await app.press('id:settings-category-experimental');
    await app.press('id:chatgpt-subscription-sign-out');
    await app.waitFor('id:chatgpt-subscription-sign-in');
    expect(signOuts).toEqual([account.clientId]);
  });
});

test('ChatGPT Subscription sends its model with each translation', async () => {
  const { preferences, translationProfile } = await import('../src/settings/preferences');
  preferences.set({
    ...DEFAULT_PREFERENCES,
    service: 'chatgpt-subscription',
    chatGPTModel: 'gpt-test',
  });
  expect(translationProfile().translationService).toEqual({
    id: 'chatgpt-subscription',
    values: { model: 'gpt-test' },
  });
  expect(translationProfile().key).toContain('chatgpt-subscription(gpt-test)');
  preferences.set(DEFAULT_PREFERENCES);
});

describe('a service per kernel', () => {
  const custom = { id: 'custom-0123456789', name: 'Mine', baseUrl: '', model: 'm' };

  test('a single saved service becomes every kernel’s', () => {
    const parsed = parsePreferences({
      engine: 'pdf_math_fast',
      service: 'openai',
      customService: custom.id,
      customServices: [custom],
    });
    expect(parsed.kernelServices).toEqual({
      pdf_inspector: custom.id,
      pdf_math_fast: custom.id,
      pdf_math_precise: custom.id,
    });
    expect([parsed.service, parsed.customService]).toEqual(['openai', custom.id]);
    expect(parsePreferences(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
  });

  test('a saved service that is gone falls back to Automatic for its kernel only', () => {
    const parsed = parsePreferences({
      engine: 'pdf_math_fast',
      service: 'openai',
      kernelServices: { pdf_inspector: 'apple-local', pdf_math_fast: 'custom-99999999' },
    });
    expect(parsed.service).toBe('auto');
    expect(parsed.kernelServices).toEqual({
      pdf_inspector: 'apple-local',
      pdf_math_fast: 'auto',
      pdf_math_precise: 'auto',
    });
  });

  test('switching kernels switches the service; deleting a custom one frees every kernel', async () => {
    const { preferences, selectedServiceId, setPreference, useCustomService } =
      await import('../src/settings/preferences');
    const now = () => selectedServiceId(preferences());
    preferences.set({ ...DEFAULT_PREFERENCES, customServices: [custom] });
    useCustomService(custom.id);
    setPreference('engine', 'pdf_math_fast');
    expect(now()).toBe('auto');
    setPreference('service', 'siliconflow-free');
    setPreference('engine', 'pdf_inspector');
    expect(now()).toBe(custom.id);
    setPreference('engine', 'pdf_math_fast');
    expect(now()).toBe('siliconflow-free');
    setPreference('customServices', []);
    expect(now()).toBe('siliconflow-free');
    setPreference('engine', 'pdf_inspector');
    expect(now()).toBe('auto');
    preferences.set(DEFAULT_PREFERENCES);
  });

  test('the menu and Compare offer ChatGPT Subscription only while it can be used', async () => {
    const { preferences } = await import('../src/settings/preferences');
    const { chatGPTAccount } = await import('../src/settings/chatgpt');
    const { menuTemplate } = await import('../src/shell/menu');
    const { compareDefaultService, compareServiceOptions } =
      await import('../src/translation/compare');
    type Item = { label?: string; submenu?: Item[] };
    const services = () => {
      const under = (items: Item[], label: string) =>
        items.find((item) => item?.label === label)?.submenu ?? [];
      const bar = menuTemplate() as unknown as Item[];
      return under(under(bar, 'Translation'), 'Service Provider').map((item) => item.label);
    };
    const compared = () => compareServiceOptions('pdf_inspector')!.map((option) => option.value);
    preferences.set({
      ...DEFAULT_PREFERENCES,
      engine: 'pdf_math_fast',
      chatGPTModel: 'gpt-test',
      kernelServices: { ...DEFAULT_PREFERENCES.kernelServices, pdf_inspector: 'apple-local' },
    });
    chatGPTAccount.set(null);
    expect(services()).not.toContain('ChatGPT Subscription');
    expect(compared()).not.toContain('chatgpt-subscription');
    chatGPTAccount.set({ clientId: 'oaiapp_1' });
    expect(services()).toContain('ChatGPT Subscription');
    expect(compared()).toContain('chatgpt-subscription');
    expect(compareDefaultService('pdf_inspector')).toBe('apple-local');
    chatGPTAccount.set(null);
    preferences.set(DEFAULT_PREFERENCES);
  });
});

describe('OpenAI-compatible settings per kernel', () => {
  const FAST = 'openai-api-key:pdf_math_fast';
  const PRECISE = 'openai-api-key:pdf_math_precise';

  test('the shared set becomes every kernel’s, its key copied in the Keychain once', async () => {
    const keychain: Keychain = new Map([['openai-api-key', 'sk-shared']]);
    const shared = { key: '', model: 'gpt-shared', baseUrl: 'https://llm.example.test/v1' };
    const first = await openHarness(
      [],
      { preferences: JSON.stringify({ service: 'openai', openai: shared }) },
      keychain,
    );
    await first.waitUntil(() => saved(first).openAIKeysPerKernel === true);
    expect([keychain.get('openai-api-key'), keychain.get(FAST), keychain.get(PRECISE)]).toEqual([
      'sk-shared',
      'sk-shared',
      'sk-shared',
    ]);
    expect(saved(first).kernelOpenAI).toEqual({
      pdf_inspector: shared,
      pdf_math_fast: shared,
      pdf_math_precise: shared,
    });
    expect(JSON.stringify(first.storage())).not.toContain('sk-shared');

    keychain.delete(FAST);
    const again = await openHarness([], { preferences: first.storage().preferences }, keychain);
    await again.press('id:gear');
    await again.wait(300);
    expect(keychain.has(FAST)).toBe(false);
  });

  test('a Keychain that refuses the copy is tried again at the next launch', async () => {
    const requests: TranslateRequest[] = [];
    let locked = true;
    class Lockable extends Map<string, string> {
      override set(account: string, secret: string): this {
        if (locked && this.size) throw new Error('locked');
        return super.set(account, secret);
      }
    }
    const keychain: Keychain = new Lockable();
    keychain.set('openai-api-key', 'sk-shared');
    const first = await openHarness(
      requests,
      { preferences: JSON.stringify({ service: 'openai', openai: { model: 'm' } }) },
      keychain,
    );
    await first.waitUntil(() => requests.some((request) => !request.cacheOnly));
    expect(requests.at(-1)!.translationService?.values?.key).toBe('sk-shared');
    await first.press('id:gear');
    await first.press('id:settings-category-translation');
    await first.press('id:setting-reuse-translations');
    expect(saved(first).openAIKeysPerKernel).toBe(false);

    locked = false;
    const again = await openHarness([], { preferences: first.storage().preferences }, keychain);
    await again.waitUntil(() => keychain.get(PRECISE) === 'sk-shared');
    await again.waitUntil(() => saved(again).openAIKeysPerKernel === true);
  });

  test('the Providers page edits the current kernel’s set only', async () => {
    const keychain: Keychain = new Map([
      ['openai-api-key', 'sk-ultra'],
      [PRECISE, 'sk-precise'],
    ]);
    const entry = (model: string) => ({ key: '', model, baseUrl: '' });
    const app = await openHarness(
      [],
      {
        preferences: JSON.stringify({
          engine: 'pdf_math_fast',
          openAIKeysPerKernel: true,
          kernelServices: {
            pdf_inspector: 'openai',
            pdf_math_fast: 'openai',
            pdf_math_precise: 'openai',
          },
          kernelOpenAI: {
            pdf_inspector: entry('ultra'),
            pdf_math_fast: entry(''),
            pdf_math_precise: entry('precise'),
          },
        }),
      },
      keychain,
    );
    await app.press('id:gear');
    await app.press('id:settings-category-providers');
    await app.press('id:provider-openai');
    await app.type('id:setting-openai-key', 'sk-fast');
    await app.submit('id:setting-openai-key');
    await app.waitUntil(() => keychain.get(FAST) === 'sk-fast');
    expect(keychain.get('openai-api-key')).toBe('sk-ultra');
    expect(keychain.get(PRECISE)).toBe('sk-precise');
    await app.type('id:setting-openai-model', 'fast-2');
    await app.submit('id:setting-openai-model');
    expect(saved(app).kernelOpenAI).toEqual({
      pdf_inspector: entry('ultra'),
      pdf_math_fast: entry('fast-2'),
      pdf_math_precise: entry('precise'),
    });
  });

  test('requests and Compare carry the set of the kernel that translates', async () => {
    const { preferences, setPreference, translationProfile } =
      await import('../src/settings/preferences');
    const { compareServiceOptions, laneJobSettings } = await import('../src/translation/compare');
    const entry = (name: string) => ({ key: `sk-${name}`, model: name, baseUrl: '' });
    preferences.set(DEFAULT_PREFERENCES);
    setPreference('kernelOpenAI', {
      pdf_inspector: { key: '', model: '', baseUrl: '' },
      pdf_math_fast: entry('fast'),
      pdf_math_precise: entry('precise'),
    });
    setPreference('engine', 'pdf_math_fast');
    setPreference('service', 'openai');
    expect(translationProfile().translationService).toEqual({
      id: 'openai',
      values: { key: 'sk-fast', model: 'fast' },
    });
    const lane = laneJobSettings({ engine: 'pdf_math_precise', service: 'openai' });
    expect(lane.profile.translationService).toEqual({
      id: 'openai',
      values: { key: 'sk-precise', model: 'precise' },
    });
    expect(lane.profile.key).toContain('openai(precise@)');
    const compared = () => compareServiceOptions('pdf_inspector')!.map((option) => option.value);
    expect(compared()).not.toContain('openai');
    setPreference('engine', 'pdf_inspector');
    setPreference('openai', entry('ultra'));
    expect(compared()).toContain('openai');
    expect(preferences().kernelOpenAI.pdf_math_fast).toEqual(entry('fast'));
    preferences.set(DEFAULT_PREFERENCES);
  });
});
