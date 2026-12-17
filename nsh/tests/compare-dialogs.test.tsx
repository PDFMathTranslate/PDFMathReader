import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000004';

interface Request {
  text: string;
  cacheOnly: boolean;
  service: { id: string; values?: Record<string, string> };
}

/** A backend translating every text as `[service] text`, recording each request. */
function backend(requests: Request[]) {
  return {
    [`POST ${ORIGIN}/api/documents`]: { status: 201, body: { id: DOCUMENT_ID } },
    [`POST ${ORIGIN}/api/layout`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as { page: number };
      return {
        body: {
          engine: 'pdf-inspector',
          paragraphs: [
            {
              id: 0,
              text: `Body of page ${body.page}`,
              x: 72,
              y: 100,
              width: 400,
              height: 40,
              fontSize: 10,
              bold: false,
            },
          ],
        },
      };
    },
    [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as {
        text: string;
        cacheOnly: boolean;
        translationService?: Request['service'];
      };
      const service = body.translationService ?? { id: 'none' };
      requests.push({ text: body.text, cacheOnly: body.cacheOnly, service });
      if (body.cacheOnly) return { status: 204, body: '' };
      return {
        headers: { 'x-translation-service': service.id, 'x-translation-outcome': 'success' },
        body: { translation: `[${service.id}] ${body.text}`, key: 'k', cached: false },
      };
    },
  };
}

async function openHarness(requests: Request[]) {
  return open('./dialogs-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }) },
    network: backend(requests) as never,
    platform: 'macos',
    width: 1000,
    height: 800,
  });
}

type App = Awaited<ReturnType<typeof openHarness>>;
const state = (app: App) => app.texts().find((text) => text.startsWith('opened:')) ?? '';

test('Quick Glossary adds a term to a new glossary and warns before replacing it', async () => {
  const app = await openHarness([]);
  await app.waitUntil(() => state(app).includes('opened:yes'));
  await app.press('glossary');
  await app.waitUntil(() => app.count('quick-glossary') === 1);
  expect(app.value('glossary-source')).toBe('Treatment effect');
  expect(app.count('glossary-replace')).toBe(0);
  expect(app.enabled('glossary-save')).toBe(false);
  await app.type('id:glossary-target', '处理效应');
  await app.press('glossary-save');
  await app.waitUntil(() => app.count('quick-glossary') === 0);
  expect(state(app)).toContain('"entries":[{"source":"Treatment effect","target":"处理效应"}]');
  expect(state(app)).toContain('"enabled":true');

  await app.press('glossary');
  await app.waitUntil(() => app.count('quick-glossary') === 1);
  expect(app.value('glossary-target')).toBe('处理效应');
  expect(app.count('glossary-replace')).toBe(1);
  await app.press('glossary-cancel');
  expect(app.count('quick-glossary')).toBe(0);
});

test('Translation Status tells an untranslated document, then its pages', async () => {
  const app = await openHarness([]);
  await app.waitUntil(() => state(app).includes('opened:yes'));
  await app.press('status-unknown');
  await app.waitUntil(() => app.count('translation-status') === 1);
  expect(app.texts()).toContain('other.pdf');
  expect(app.count('status-total')).toBe(0);
  await app.press('status-close');
  await app.waitUntil(() => app.texts().includes('[auto] Body of page 1'));
  await app.press('status');
  await app.waitUntil(() => app.count('status-total') === 1);
  expect(app.texts()).toContain('dialogs.pdf');
  const texts = app.texts();
  expect(texts[texts.indexOf('Total pages') + 1]).toBe('3');
  expect(texts[texts.indexOf('Completed') + 1]).toBe('3');
});

test('a custom service sends its own base URL, model and key', async () => {
  const requests: Request[] = [];
  const app = await openHarness(requests);
  await app.waitUntil(() => state(app).includes('opened:yes'));
  await app.press('custom');
  expect(state(app)).toContain('service:openai/custom-0a1b2c3d4e5f');
  await app.waitUntil(() => app.texts().includes('[custom-0a1b2c3d4e5f] Body of page 1'));
  const custom = requests.find(
    (request) => !request.cacheOnly && request.service.id === 'custom-0a1b2c3d4e5f',
  );
  expect(custom?.service.values).toEqual({
    key: 'sk-lab',
    model: 'lab-model',
    base_url: 'https://llm.example/v1',
  });
});

test('Compare translates each side with its own service', async () => {
  const requests: Request[] = [];
  const app = await openHarness(requests);
  await app.waitUntil(() => app.texts().includes('[auto] Body of page 1'));
  await app.press('compare');
  await app.waitUntil(() => app.count('translation-compare') === 1);
  expect(app.count('compare-left-page-1')).toBe(1);
  expect(app.count('compare-picker')).toBe(1);
  await app.waitUntil(() => app.count('compare-left-page-1') === 1);
  await app.press('compare-start');
  await app.waitUntil(() => app.count('compare-picker') === 0);
  await app.waitUntil(() =>
    requests.some((request) => !request.cacheOnly && request.service.id !== 'auto'),
  );
  const right = requests.find((request) => !request.cacheOnly && request.service.id !== 'auto');
  await app.waitUntil(() => app.texts().includes(`[${right?.service.id}] Body of page 1`));
  expect(app.count('compare-right-page-1')).toBe(1);
  await app.press('compare-close');
  expect(app.count('translation-compare')).toBe(0);
});
