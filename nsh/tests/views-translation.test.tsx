import { expect, open, test } from 'nsh/test';
import { ownUserData } from './user-data';
import { samplePdf } from './sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const DOCUMENT_ID = 'doc0123456789abc';

const PAPER = samplePdf(
  Array.from({ length: 3 }, (_, index) => [`Paper page ${index + 1}`, '', 'Body text.']),
);

/** The app with `preferences` saved, counting the layout requests translation starts with;
 * `versions` are the translation versions the backend keeps for the document. */
async function launch(
  preferences: object,
  versions: object[] = [],
  storage: Record<string, string> = {},
) {
  const layouts: number[] = [];
  const app = await open('../App.tsx', {
    modules: ownUserData(),
    storage: { backend: BACKEND, preferences: JSON.stringify(preferences), ...storage },
    network: {
      [`POST ${ORIGIN}/api/documents`]: () => ({ status: 201, body: { id: DOCUMENT_ID } }),
      [`GET ${ORIGIN}/api/documents/${DOCUMENT_ID}/translation-versions`]: { body: { versions } },
      [`POST ${ORIGIN}/api/layout`]: () => {
        layouts.push(Date.now());
        return { body: { paragraphs: [] } };
      },
      [`POST ${ORIGIN}/*`]: { body: {} },
      [`GET ${ORIGIN}/*`]: { body: {} },
    } as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'paper.pdf', type: 'application/pdf', data: PAPER }]);
  await app.waitFor('id:library');
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  return { app, layouts };
}

function translated(app: Awaited<ReturnType<typeof launch>>['app']): boolean {
  return app.accessibility('id:translation-toggle')!.pressed === 'true';
}

test('a document opened as the original goes on translating under it', async () => {
  const { app, layouts } = await launch({ documentOpenMode: 'original' });
  expect(translated(app)).toBe(false);
  await app.waitUntil(() => layouts.length > 0, { timeout: 5000 });
  expect(translated(app)).toBe(false);
});

test('Manual waits to translate until the translation is shown', async () => {
  const { app, layouts } = await launch({ documentOpenMode: 'manual' });
  await app.wait(1500);
  expect(translated(app)).toBe(false);
  expect(layouts.length).toBe(0);
  await app.press('id:translation-toggle');
  await app.waitUntil(() => layouts.length > 0, { timeout: 5000 });
});

test('a document with a cached translation in the target language opens translated', async () => {
  const { app } = await launch({ documentOpenMode: 'original' }, [
    { engine: 'pdf_inspector', language: 'Simplified Chinese' },
  ]);
  await app.waitUntil(() => translated(app), { timeout: 5000 });
});

test('a cached translation in another language switches the target language to it', async () => {
  const { app } = await launch(
    { documentOpenMode: 'original', targetLanguage: 'Simplified Chinese' },
    [{ engine: 'pdf_inspector', language: 'Japanese' }],
  );
  await app.waitUntil(() => translated(app), { timeout: 5000 });
  await app.waitUntil(
    () => JSON.parse(app.storage().preferences ?? '{}').targetLanguage === 'Japanese',
  );
});

test('the cached version in the current kernel and language opens before the others', async () => {
  const { cachedOpenOrder } = await import('../src/settings/apply');
  const versions = [
    { engine: 'pdf_inspector', language: 'Japanese' },
    { engine: 'fast', language: 'French' },
    { engine: 'pdf_inspector', language: 'French' },
  ];
  expect(cachedOpenOrder(versions, { engine: 'pdf_inspector', language: 'French' })).toEqual([
    versions[2],
    versions[0],
    versions[1],
  ]);
});

test('Stop All Tasks, saved at the last quit, holds translation until it is shown again', async () => {
  const { app, layouts } = await launch({ automatic: false });
  await app.wait(1500);
  expect(layouts.length).toBe(0);
  await app.press('id:translation-toggle');
  await app.press('id:translation-toggle');
  await app.waitUntil(() => layouts.length > 0, { timeout: 5000 });
  await app.waitUntil(() => JSON.parse(app.storage().preferences ?? '{}').automatic === true);
});

const CUSTOM = {
  id: 'custom-0123456789',
  name: 'Mine',
  baseUrl: 'https://llm.example.test/v1',
  model: 'm',
};

/** The document's id in the library, read off what opening it remembered. */
async function rememberedIn(app: Awaited<ReturnType<typeof launch>>['app']) {
  const read = () => Object.entries(JSON.parse(app.storage()['document-translations'] ?? '{}'));
  await app.waitUntil(() => read().length > 0, { timeout: 5000 });
  return read()[0] as [string, { engine: string; service: string }];
}

test('a document reopens with the kernel and service it was last read with', async () => {
  const first = await launch({
    service: 'openai',
    customService: CUSTOM.id,
    customServices: [CUSTOM],
  });
  const [id, last] = await rememberedIn(first.app);
  expect(last).toEqual({ engine: 'pdf_inspector', service: CUSTOM.id });

  const saved = { 'document-translations': JSON.stringify({ [id]: last }) };
  const { app } = await launch(
    { service: 'siliconflow-free', customServices: [CUSTOM] },
    [],
    saved,
  );
  await app.waitUntil(
    () => JSON.parse(app.storage().preferences ?? '{}').customService === CUSTOM.id,
    { timeout: 5000 },
  );
  expect(JSON.parse(app.storage().preferences!).service).toBe('openai');
});

test('a remembered service that was deleted leaves the current one', async () => {
  const first = await launch({});
  const [id] = await rememberedIn(first.app);
  const gone = { engine: 'pdf_inspector', service: 'custom-99999999' };
  const { app } = await launch({ service: 'siliconflow-free' }, [], {
    'document-translations': JSON.stringify({ [id]: gone }),
  });
  await app.waitUntil(
    () =>
      JSON.parse(app.storage()['document-translations'] ?? '{}')[id]?.service ===
      'siliconflow-free',
    { timeout: 5000 },
  );
  expect(JSON.parse(app.storage().preferences!).service).toBe('siliconflow-free');
});

test('with its kernel remembered, only that kernel\u2019s cached versions open', async () => {
  const { documentOpenOrder } = await import('../src/settings/apply');
  const versions = [
    { engine: 'pdf_math_fast', language: 'French' },
    { engine: 'pdf_inspector', language: 'Japanese' },
  ];
  const current = { engine: 'pdf_inspector', language: 'French' };
  expect(documentOpenOrder(versions, current, true)).toEqual([versions[1]]);
  expect(documentOpenOrder(versions, current, false)).toEqual(versions);
});

test('reopening with another kernel keeps each kernel\u2019s own service', async () => {
  const first = await launch({});
  const [id] = await rememberedIn(first.app);
  const last = { engine: 'pdf_inspector', service: 'apple-local' };
  const { app } = await launch(
    {
      engine: 'pdf_math_fast',
      kernelServices: {
        pdf_inspector: 'auto',
        pdf_math_fast: 'siliconflow-free',
        pdf_math_precise: 'auto',
      },
    },
    [],
    { 'document-translations': JSON.stringify({ [id]: last }) },
  );
  const saved = () => JSON.parse(app.storage().preferences ?? '{}');
  await app.waitUntil(() => saved().service === 'apple-local', { timeout: 5000 });
  expect(saved().engine).toBe('pdf_inspector');
  expect(saved().kernelServices).toEqual({
    pdf_inspector: 'apple-local',
    pdf_math_fast: 'siliconflow-free',
    pdf_math_precise: 'auto',
  });
});
