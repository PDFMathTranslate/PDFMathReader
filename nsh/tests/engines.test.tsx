import { setPreference } from '../src/settings/preferences';
import { localizedFailure, kernelFailureText } from '../src/translation/kernelFailure';
import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000002';

interface MathRequest {
  url: string;
  cacheOnly: boolean;
  service: { id: string; values?: Record<string, string> } | undefined;
  progressId?: string;
}

interface Recorded {
  math: MathRequest[];
  layouts: string[];
  imported: number;
  installs: string[];
}

/** A backend with Fast installed and Precise not (until `install`), whose
 * Fast misses the cache and then answers with a translated page. */
function backend(recorded: Recorded) {
  const precise = { installed: false };
  const state = (id: string, available: boolean) => ({
    id,
    label: id,
    installed: available,
    available,
    ...(available ? { version: '1.0' } : { reason: 'Kernel environment is not installed.' }),
  });
  return {
    [`GET ${ORIGIN}/api/engines`]: () => ({
      body: {
        uv: { available: true, path: '/uv', version: 'uv 0.13' },
        engines: [
          state('pdf_inspector', true),
          state('pdf_math_fast', true),
          state('pdf_math_precise', precise.installed),
        ],
      },
    }),
    [`POST ${ORIGIN}/api/engines/pdf_math_precise/install`]: () => {
      recorded.installs.push('pdf_math_precise');
      precise.installed = true;
      return { body: state('pdf_math_precise', true), delay: 50 };
    },
    [`GET ${ORIGIN}/api/engines/pdf_math_fast/services`]: {
      body: {
        services: [
          {
            id: 'openai',
            fields: [{ id: 'base_url' }, { id: 'api_key', secret: true }, { id: 'model' }],
          },
        ],
      },
    },
    [`POST ${ORIGIN}/api/documents`]: { status: 201, body: { id: DOCUMENT_ID } },
    [`POST ${ORIGIN}/api/math-page*`]: (request: { url: string; body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as {
        cacheOnly: boolean;
        translationService?: MathRequest['service'];
        progressId?: string;
        documentId: string;
      };
      recorded.math.push({
        url: request.url,
        cacheOnly: body.cacheOnly,
        service: body.translationService,
        progressId: body.progressId,
      });
      if (body.cacheOnly) return { status: 204, body: '' };
      return {
        headers: {
          'content-type': 'application/pdf',
          'x-layout-key': 'layout-1',
          'x-translation-cache': 'miss',
          'x-translation-model': 'stub',
        },
        body: '%PDF-1.4 translated',
        delay: 200,
      };
    },
    [`GET ${ORIGIN}/api/math-progress/*`]: {
      body: { stage: 'Translate', completed: 1, total: 4, percent: null },
    },
    [`GET ${ORIGIN}/api/math-layout/layout-1`]: () => {
      recorded.layouts.push('layout-1');
      return {
        body: {
          paragraphs: [
            {
              id: 'fast-1-0',
              page: 1,
              text: 'Synthetic control methods.',
              translation: '合成控制法。',
              sourceBox: { x: 72, y: 52, width: 300, height: 14 },
              fontSize: 12,
            },
          ],
        },
      };
    },
  };
}

async function openHarness(
  recorded: Recorded,
  extra: { storage?: Record<string, string>; modules?: Record<string, unknown> } = {},
) {
  return open('./engines-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }), ...extra.storage },
    network: backend(recorded) as never,
    modules: {
      'pdf-native': {
        'Pdf.configure': () => undefined,
        'Pdf.importBytes': () => ({
          id: 'doc0123456789abc',
          title: 'paper',
          pages: [{ width: 612, height: 792 }],
        }),
        'Pdf.renderPage': (id: string) => `/tmp/${id}.png`,
        'Pdf.documentBytes': () => new Uint8Array([37, 80, 68, 70]),
        'Pdf.importTranslatedPage': () => {
          recorded.imported++;
          return { id: 'translated012345', title: '', pages: [{ width: 612, height: 792 }] };
        },
        ...extra.modules,
      },
    },
    width: 760,
    height: 900,
  });
}

const fresh = (): Recorded => ({ math: [], layouts: [], imported: 0, installs: [] });

test('a chosen kernel that is not available translates nothing and reports why, as in Electron', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded);
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_fast=yes')));
  expect(app.texts()).toContain(
    'checked=true pdf_inspector=yes pdf_math_fast=yes pdf_math_precise=no',
  );
  await app.press('engine-precise');
  expect(app.texts()).toContain('active=pdf_math_precise chosen=pdf_math_precise');
  await app.waitUntil(() =>
    app.texts().includes('failure=pdf_math_precise:Kernel environment is not installed.'),
  );
  await app.wait(300);
  expect(recorded.math.filter((request) => request.url.includes('pdf_math_precise'))).toEqual([]);
  expect(app.texts()).toContain('waiting');
  await app.press('engine-fast');
  expect(app.texts()).toContain('active=pdf_math_fast chosen=pdf_math_fast');
  await app.waitUntil(() => app.texts().includes('failure=-'));
});

test('installing a kernel makes it selectable', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded);
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_precise=no')));
  await app.press('engine-precise');
  expect(app.texts()).toContain('active=pdf_math_precise chosen=pdf_math_precise');
  await app.waitUntil(() =>
    app.texts().some((text) => text.startsWith('failure=pdf_math_precise')),
  );
  await app.press('install-precise');
  await app.waitUntil(() => app.texts().includes('installing=-') && recorded.installs.length > 0);
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_precise=yes')));
  expect(recorded.installs).toEqual(['pdf_math_precise']);
  expect(app.texts()).toContain('active=pdf_math_precise chosen=pdf_math_precise');
  expect(app.texts()).toContain('error=-');
  await app.waitUntil(() => app.texts().includes('failure=-'));
});

test('Fast translates the page through the cache, the kernel and its layout', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded);
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_fast=yes')));
  await app.press('service-stub');
  await app.press('engine-fast');
  await app.waitUntil(() => app.texts().includes('math:1:miss'));
  await app.waitUntil(() => app.count('id:math-page-1') === 1);
  expect(recorded.math.map((item) => item.cacheOnly)).toEqual([true, false]);
  const query = new URL(recorded.math[1].url).searchParams;
  expect(query.get('engine')).toBe('pdf_math_fast');
  expect(query.get('page')).toBe('1');
  expect(recorded.math[1].service).toEqual({
    id: 'openai',
    values: { api_key: 'stub', base_url: 'http://127.0.0.1:5288/v1', model: 'stub' },
  });
  expect(recorded.math[1].progressId).toMatch(/^page-[0-9a-f]{24}$/);
  expect(recorded.layouts).toEqual(['layout-1']);
  expect(recorded.imported).toBe(1);
});

test('going back to PDF Inspector stops drawing the kernel page', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded);
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_fast=yes')));
  await app.press('engine-fast');
  await app.waitUntil(() => app.texts().includes('math:1:miss'));
  await app.press('engine-inspector');
  await app.waitUntil(() => app.count('id:math-page-1') === 0);
  await app.press('engine-fast');
  await app.waitUntil(() => app.texts().includes('math:1:miss'));
  expect(recorded.math.filter((item) => !item.cacheOnly)).toHaveLength(1);
});

test('Show translations over the original draws the covered copy of the kernel page', async () => {
  const recorded = fresh();
  const renders: string[] = [];
  const covers: { id: string; boxes: number[] }[] = [];
  const app = await openHarness(recorded, {
    storage: { preferences: JSON.stringify({ coverOriginalText: true }) },
    modules: {
      'Pdf.renderPage': (id: string) => {
        renders.push(id);
        return `/tmp/${id}.png`;
      },
      'Pdf.coverTranslatedPage': (id: string, boxes: number[]) => {
        covers.push({ id, boxes });
        return 'covered012345678';
      },
    },
  });
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_fast=yes')));
  await app.press('service-stub');
  await app.press('engine-fast');
  await app.waitUntil(() => renders.includes('covered012345678'), { timeout: 8000 });
  expect(covers[0]).toEqual({ id: 'translated012345', boxes: [72, 52, 300, 14, 0, 0, 0, 0, 12] });
  expect(renders).not.toContain('translated012345');
});

test('a missing prompt file is reported in the interface language', () => {
  setPreference('interfaceLanguage', 'zh-CN');
  expect(localizedFailure('Prompt file not found: /a b.txt')).toBe('找不到提示词文件: /a b.txt');
  expect(kernelFailureText('retry')).toBe('重试');
  setPreference('interfaceLanguage', 'en');
  expect(localizedFailure('Kernel crashed')).toBe('Kernel crashed');
});
