import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);

async function openSection(models: unknown = { models: [{ id: 'lab-small' }, 'lab-large'] }) {
  return open('./custom-services-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }) },
    network: {
      [`POST ${ORIGIN}/api/providers/models`]: (request: { body?: string | null }) => {
        const body = JSON.parse(request.body ?? '{}') as { baseUrl: string; apiKey: string };
        return body.apiKey === 'sk-lab' && body.baseUrl === 'https://llm.example/v1'
          ? { body: models }
          : { status: 401, body: { error: 'Invalid key' } };
      },
    } as never,
    platform: 'macos',
    width: 700,
    height: 900,
  });
}

type App = Awaited<ReturnType<typeof openSection>>;
const state = (app: App) => app.texts().find((text) => text.startsWith('services:')) ?? '';

test('custom services get unique names and need a base URL, model and key before use', async () => {
  const app = await openSection();
  await app.press('custom-service-add');
  await app.press('custom-service-add');
  expect(state(app)).toContain(
    'services:[["OpenAI-compatible service",""],["OpenAI-compatible service 2",""]]',
  );
  expect(app.enabled('custom-service-0-use')).toBe(false);
  expect(app.enabled('custom-service-0-load-models')).toBe(false);
  await app.type('id:custom-service-0-base-url', 'https://llm.example/v1\n');
  await app.type('id:custom-service-0-key', 'sk-lab\n');
  expect(app.enabled('custom-service-0-use')).toBe(false);
  await app.press('custom-service-0-load-models');
  await app.waitFor('id:custom-service-0-models');
  expect(app.count('custom-service-1-models')).toBe(0);
  await app.type('id:custom-service-0-model', 'lab-small\n');
  await app.waitUntil(() => state(app).includes('["OpenAI-compatible service","lab-small"]'));
  expect(app.enabled('custom-service-0-use')).toBe(true);
  await app.press('custom-service-0-use');
  expect(state(app)).toContain('use:openai/custom');
  expect(state(app)).toContain('selection:custom');
  await app.press('custom-service-0-remove');
  expect(state(app)).toContain('use:auto/');
  expect(state(app)).toContain('services:[["OpenAI-compatible service 2",""]]');
});

test('a key the endpoint refuses shows why the models did not load', async () => {
  const app = await openSection();
  await app.press('custom-service-add');
  await app.type('id:custom-service-0-base-url', 'https://llm.example/v1\n');
  await app.type('id:custom-service-0-key', 'sk-wrong\n');
  await app.press('custom-service-0-load-models');
  await app.waitUntil(() => app.texts().some((text) => text.startsWith('Could not load models')));
  expect(app.count('custom-service-0-models')).toBe(0);
});
