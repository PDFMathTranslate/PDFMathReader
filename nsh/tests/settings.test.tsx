import { describe, expect, open, test } from 'nsh/test';
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/settings/preferences';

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

async function openHarness(
  requests: TranslateRequest[],
  storage: Record<string, string> = {},
  keychain: Keychain = new Map(),
  routes: Record<string, unknown> = {},
) {
  return open('./settings-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }), ...storage },
    network: { ...backend(requests), ...routes } as never,
    modules: {
      'pdf-native': {
        'Pdf.documentBytes': () => new Uint8Array([37, 80, 68, 70]),
        'Keychain.get': (account: string) => keychain.get(account) ?? null,
        'Keychain.set': (account: string, secret: string) => {
          if (secret) keychain.set(account, secret);
          else keychain.delete(account);
        },
        'Keychain.delete': (account: string) => void keychain.delete(account),
      },
    },
    locale: 'en-US',
    platform: 'macos',
    width: 1280,
    height: 860,
  });
}

function saved(app: { storage(): Record<string, string> }) {
  return JSON.parse(app.storage().preferences ?? '{}') as Record<string, unknown>;
}

describe('preferences', () => {
  test('unknown or unsupported values fall back to the defaults', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences({ engine: 'pdf_math_precise' }).engine).toBe('pdf_math_precise');
    const parsed = parsePreferences({
      engine: 'pdf_math_unknown',
      service: 'chatgpt-subscription',
      targetLanguage: 'Klingon',
      sourceLanguage: 'German',
      translationMode: 'full',
      interactionMode: 'comparison',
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
  test('the gear, the close button, Escape and ⌘, open and close it', async () => {
    const app = await openHarness([]);
    expect(app.shows('id:settings-panel')).toBe(false);
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    expect(app.texts()).toContain('General');
    expect(app.texts()).toContain('Providers');
    await app.press('id:settings-close');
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

  test('categories switch the page; unsupported kernels and services cannot be chosen', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    expect(app.accessibility('id:setting-engine-pdf_inspector')?.checked).toBe('true');
    expect(app.enabled('id:setting-engine-pdf_math_precise')).toBe(false);
    expect(app.enabled('id:setting-engine-pdf_math_fast')).toBe(false);
    await app.press('id:settings-category-providers');
    expect(app.texts()).toContain('Translation service');
    expect(app.enabled('id:setting-service-chatgpt-subscription')).toBe(false);
    expect(app.accessibility('id:setting-service-auto')?.checked).toBe('true');
    await app.press('id:settings-category-appearance');
    await app.press('id:setting-appearance-dark');
    expect(saved(app).appearance).toBe('dark');
  });
  test('Liquid Glass and Reduce transparency are saved', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-appearance');
    expect(app.accessibility('id:setting-liquid-glass')?.checked).toBe('true');
    expect(app.accessibility('id:setting-reduce-transparency')?.checked).toBe('false');
    await app.press('id:setting-reduce-transparency');
    expect(saved(app).reduceTransparency).toBe(true);
    await app.press('id:setting-liquid-glass');
    expect(saved(app).interfaceStyle).toBe('default');
    expect(app.accessibility('id:setting-liquid-glass')?.checked).toBe('false');
  });
});

describe('kernels', () => {
  test('a kernel tile is chosen once installed; Install installs it', async () => {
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
        body: { uv: { available: true }, engines: [fast, precise] },
      }),
      [`POST ${ORIGIN}/api/engines/pdf_math_fast/install`]: () => {
        installs.push('pdf_math_fast');
        Object.assign(fast, { installed: true, available: true, version: '1.0.0' });
        return { body: fast };
      },
    });
    await app.press('id:gear');
    await app.waitFor('id:settings-panel');
    await app.waitUntil(() => app.enabled('id:setting-engine-pdf_math_precise'));
    expect(app.texts()).toContain('Installed 2.1.0');
    expect(app.shows('id:engine-install-pdf_math_precise')).toBe(false);
    expect(app.enabled('id:setting-engine-pdf_math_fast')).toBe(false);
    expect(app.texts()).toContain('Not installed');

    await app.press('id:setting-engine-pdf_math_precise');
    expect(saved(app).engine).toBe('pdf_math_precise');

    await app.press('id:engine-install-pdf_math_fast');
    await app.waitUntil(() => app.enabled('id:setting-engine-pdf_math_fast'));
    expect(installs).toEqual(['pdf_math_fast']);
    expect(app.texts()).toContain('Installed 1.0.0');
    expect(app.shows('id:engine-install-pdf_math_fast')).toBe(false);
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
    await app.press('id:gear');
    await app.press('id:settings-category-translation');
    expect(app.texts()).toContain('日本語');
    expect(app.texts()).toContain('Deutsch');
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
    await app.press('text:Français');
    await app.waitUntil(() => app.texts().includes('[French/auto] Body text'));
    expect(app.texts()).not.toContain('[Simplified Chinese/auto] Body text');
    expect(saved(app).targetLanguage).toBe('French');
    await app.press('id:settings-category-providers');
    await app.press('id:setting-service-siliconflow-free');
    await app.waitUntil(() => app.texts().includes('[French/siliconflow-free] Body text'));
    expect(saved(app).service).toBe('siliconflow-free');
    await app.press('id:setting-service-openai');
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
  });
});

describe('interface', () => {
  test('the interface language follows the system, or the one chosen', async () => {
    const app = await openHarness([]);
    await app.press('id:gear');
    await app.press('id:settings-category-appearance');
    expect(app.texts()).toContain('System language');
    await app.press('id:setting-interface-language');
    await app.press('text:简体中文');
    await app.waitFor('text:外观');
    expect(saved(app).interfaceLanguage).toBe('zh');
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
