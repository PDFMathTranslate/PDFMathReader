import { describe, expect, open, test } from 'nsh/test';
import { companionDetail } from '../src/companion/companion';
import { isEpub, openablePath, openableExtensions } from '../src/epub/epub';
import { remoteKernelFor, remoteKernelKey } from '../src/remote/remoteKernel';
import { DEFAULT_PREFERENCES, preferences } from '../src/settings/preferences';

describe('remote Precise kernel', () => {
  test('only Precise requests carry it, and only while it is on with a URL', () => {
    preferences.set({
      ...DEFAULT_PREFERENCES,
      remoteKernel: { enabled: true, url: ' http://10.0.0.2:8890 ', service: ' deepl ' },
    });
    expect(remoteKernelFor('pdf_math_precise')).toEqual({
      url: 'http://10.0.0.2:8890',
      service: 'deepl',
    });
    expect(remoteKernelFor('pdf_math_fast')).toBe(undefined);
    expect(remoteKernelKey('pdf_math_precise')).toBe('|remote:http://10.0.0.2:8890@deepl');
    expect(remoteKernelKey('pdf_inspector')).toBe('');
    preferences.set({
      ...DEFAULT_PREFERENCES,
      remoteKernel: { enabled: false, url: 'http://10.0.0.2:8890', service: '' },
    });
    expect(remoteKernelFor('pdf_math_precise')).toBe(undefined);
    preferences.set(DEFAULT_PREFERENCES);
  });
});

describe('kernel sharing', () => {
  test("the dialog's text follows Electron's", () => {
    preferences.set({ ...DEFAULT_PREFERENCES, interfaceLanguage: 'en' });
    const state = {
      enabled: true,
      running: true,
      addresses: ['http://mac.local:8891', 'http://192.168.1.5:8891'],
      pairingCode: 'ABCD-EF23',
      discovery: false,
      advertising: false,
      error: '',
    };
    expect(companionDetail(null).startsWith('PDFMathReader on iPhone and iPad')).toBe(true);
    const detail = companionDetail(state);
    expect(detail.includes('Address: http://mac.local:8891\n    http://192.168.1.5:8891')).toBe(
      true,
    );
    expect(detail.includes('Pairing code: ABCD-EF23')).toBe(true);
    expect(companionDetail({ ...state, running: false, error: 'port-in-use:8891' })).toBe(
      'Kernel sharing could not start.\n\nPort 8891 is already in use on this computer.',
    );
    preferences.set(DEFAULT_PREFERENCES);
  });
});

describe('EPUB files', () => {
  test('open only while EPUB support is on', () => {
    preferences.set({ ...DEFAULT_PREFERENCES, epubEnabled: false });
    expect(isEpub('/x/Book.EPUB')).toBe(true);
    expect(openablePath('/x/Book.epub')).toBe(false);
    expect(openableExtensions()).toEqual(['pdf']);
    preferences.set(DEFAULT_PREFERENCES);
    expect(openablePath('/x/Book.epub')).toBe(true);
    expect(openableExtensions()).toEqual(['pdf', 'epub']);
    expect(openablePath('/x/Notes.txt')).toBe(false);
    preferences.set(DEFAULT_PREFERENCES);
  });
});

const ORIGIN = 'http://127.0.0.1:5198';

describe('EPUB import and the remote kernel check, end to end', () => {
  test('a book becomes A5 pages with its outline; the check reads the health route', async () => {
    const checked: string[] = [];
    const app = await open('./aids-devices-harness.tsx', {
      storage: { backend: JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) }) },
      network: {
        [`POST ${ORIGIN}/api/remote-kernel/health`]: (request: { body?: string | null }) => {
          const url = (JSON.parse(request.body ?? '{}') as { url?: string }).url ?? '';
          checked.push(url);
          if (!/^https?:/.test(url)) return { status: 400, body: { error: 'Invalid server URL' } };
          if (url.includes('10.0.0.9'))
            return { status: 503, body: { ok: false, reason: 'Health check failed' } };
          return { body: { ok: true, version: '2.0.1' } };
        },
      } as never,
      width: 640,
      height: 420,
      platform: 'macos',
    });
    await app.waitFor('id:devices-ready', { timeout: 120000 });
    const texts = app.texts();
    const line = (prefix: string) =>
      texts.find((text) => text.startsWith(prefix)) ?? texts.join(' / ');
    expect(line('epub-title:')).toBe('epub-title:Donor Pools.epub');
    expect(line('epub-pages:')).toBe('epub-pages:true:420x596');
    expect(line('epub-same:')).toBe('epub-same:true');
    expect(line('epub-text:')).toBe('epub-text:true:true');
    expect(line('epub-outline:')).toBe('epub-outline:Weighting Donors@false|Inference@true');
    expect(line('remote:')).toBe('remote:invalid:unavailable:2.0.1');
    expect(checked).toEqual(['ftp://example.com', 'http://10.0.0.9:8890', 'http://10.0.0.2:8890']);
  });
});
