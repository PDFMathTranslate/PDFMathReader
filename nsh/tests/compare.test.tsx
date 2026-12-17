import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000003';

interface Recorded {
  layouts: number[];
  translations: { text: string; cacheOnly: boolean; force: boolean; glossary?: unknown }[];
  references: number;
  continuations?: string[];
}

function paragraphs(page: number) {
  return [
    {
      id: 0,
      text: `Heading ${page}`,
      x: 72,
      y: 60,
      width: 300,
      height: 20,
      fontSize: 18,
      bold: true,
    },
    {
      id: 1,
      text: `Body of page ${page}`,
      x: 72,
      y: 100,
      width: 400,
      height: 40,
      fontSize: 10,
      bold: false,
    },
  ];
}

/** A backend whose translations count up per text (`[译1] …`, `[译2] …`), answering each after
 * `delay` ms, with the reference list starting on page 3. */
function backend(recorded: Recorded, delay = 0, layout: (page: number) => unknown[] = paragraphs) {
  const counts = new Map<string, number>();
  return {
    [`POST ${ORIGIN}/api/paragraph-continuation`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as { before: string; after: string };
      recorded.continuations?.push(`${body.before}|${body.after}`);
      return {
        body: {
          status: 'classified',
          combine: body.before === 'the end of page 1 runs on' && body.after.startsWith('into'),
        },
      };
    },
    [`POST ${ORIGIN}/api/documents`]: { status: 201, body: { id: DOCUMENT_ID } },
    [`POST ${ORIGIN}/api/layout`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as { page: number };
      recorded.layouts.push(body.page);
      return { body: { engine: 'pdf-inspector', paragraphs: layout(body.page) } };
    },
    [`POST ${ORIGIN}/api/references-start`]: () => {
      recorded.references++;
      return { body: { page: 3 } };
    },
    [`GET ${ORIGIN}/api/documents/${DOCUMENT_ID}/translation-versions`]: {
      body: { versions: [{ engine: 'pdf_inspector', language: 'Japanese', service: 'OpenAI' }] },
    },
    [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as {
        text: string;
        cacheOnly: boolean;
        forceRetranslation?: boolean;
        glossary?: unknown;
      };
      recorded.translations.push({
        text: body.text,
        cacheOnly: body.cacheOnly,
        force: body.forceRetranslation === true,
        glossary: body.glossary,
      });
      if (body.cacheOnly) return { status: 204, body: '' };
      const count = (counts.get(body.text) ?? 0) + 1;
      counts.set(body.text, count);
      return {
        delay,
        headers: { 'x-translation-service': 'stub', 'x-translation-outcome': 'success' },
        body: {
          translation: `[译${count}] ${body.text}`,
          key: 'k',
          model: 'stub-model',
          cached: false,
        },
      };
    },
  };
}

const TEN_PAGES = {
  id: 'doc0123456789abc',
  title: 'ten',
  pages: Array.from({ length: 10 }, () => ({ width: 612, height: 792 })),
};

async function openHarness(
  recorded: Recorded,
  storage: Record<string, string> = {},
  delay = 0,
  layout?: (page: number) => unknown[],
) {
  return open('./compare-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }), ...storage },
    network: backend(recorded, delay, layout) as never,
    modules: {
      'pdf-native': {
        'Pdf.documentBytes': () => new Uint8Array([37, 80, 68, 70]),
        'Pdf.open': () => TEN_PAGES,
      },
    },
    platform: 'macos',
    width: 800,
    height: 900,
  });
}

type App = Awaited<ReturnType<typeof openHarness>>;
const status = (app: App) => app.texts().find((text) => text.startsWith('mode:')) ?? '';
const shownTimes = (app: App, text: string) => app.texts().filter((item) => item === text).length;

const fresh = (): Recorded => ({ layouts: [], translations: [], references: 0 });
const pages = (recorded: Recorded) => [...new Set(recorded.layouts)].sort((a, b) => a - b);

test('comparison mode switches a paragraph between translation and original on click', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { comparison: '1' });
  await app.waitUntil(() => app.texts().includes('[译1] Body of page 1'));
  expect(status(app)).toContain('mode:comparison');
  await app.press('paragraph-1-1');
  expect(app.texts()).not.toContain('[译1] Body of page 1');
  expect(app.texts()).toContain('[译1] Heading 1');
  await app.wait(600);
  await app.press('paragraph-1-1');
  expect(app.texts()).toContain('[译1] Body of page 1');
  await app.wait(600);
  await app.press('paragraph-1-1');
  expect(app.texts()).not.toContain('[译1] Body of page 1');
  await app.press('reading');
  expect(app.texts()).toContain('[译1] Body of page 1');
  expect(app.count('paragraph-1-1')).toBe(0);
});

test('⌘C in comparison mode copies the hovered paragraph as it shows', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { comparison: '1' });
  await app.waitUntil(() => app.texts().includes('[译1] Heading 1'));
  await app.hover('paragraph-1-0');
  await app.press('copy');
  expect(app.clipboard()).toBe('[译1] Heading 1');
  await app.press('paragraph-1-0');
  await app.hover('paragraph-1-0');
  await app.press('copy');
  expect(app.clipboard()).toBe('Heading 1');
});

test('paragraph details show the original, retranslate and switch versions', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { comparison: '1' });
  await app.waitUntil(() => app.texts().includes('[译1] Body of page 1'));
  await app.rightClick('paragraph-1-1');
  await app.press('menu-paragraph-details');
  await app.waitUntil(() => app.count('paragraph-details') === 1);
  expect(app.texts()).toContain('Body of page 1');
  expect(shownTimes(app, '[译1] Body of page 1')).toBe(2);
  await app.waitUntil(() => app.count('document-version-pdf_inspector-Japanese') === 1);
  await app.press('paragraph-retranslate');
  await app.waitUntil(() => shownTimes(app, '[译2] Body of page 1') === 2);
  const forced = recorded.translations.filter((item) => item.force);
  expect(forced.map((item) => `${item.text}:${item.cacheOnly}`)).toEqual(['Body of page 1:false']);
  expect(app.count('paragraph-version-1')).toBe(1);
  await app.press('paragraph-version-0');
  expect(shownTimes(app, '[译1] Body of page 1')).toBe(2);
  expect(shownTimes(app, '[译2] Body of page 1')).toBe(0);
  await app.press('paragraph-details-close');
  expect(app.count('paragraph-details')).toBe(0);
});

test('reading ahead translates pages beyond those on screen', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { shown: '1', mode: 'reading-ahead' });
  await app.waitUntil(() => pages(recorded).length === 7);
  await app.wait(200);
  expect(pages(recorded)).toEqual([1, 2, 3, 4, 5, 6, 7]);
});

test('the reading mode translates only the pages on screen', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { shown: '1', mode: 'reading' });
  await app.waitUntil(() => app.texts().includes('[译1] Body of page 1'));
  await app.wait(200);
  expect(pages(recorded)).toEqual([1]);
});

test('entire document translates every page, and skip references stops after them', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { shown: '1', mode: 'full' });
  await app.waitUntil(() => pages(recorded).length === 10);
  await app.waitUntil(() => status(app).includes('percent:idle'));
  expect(status(app)).toContain('10=done');

  const skipping = fresh();
  const other = await openHarness(skipping, { shown: '1', mode: 'full', skipReferences: '1' });
  await other.waitUntil(() => status(other).includes('10=skipped'));
  await other.waitUntil(() => status(other).includes('percent:idle'));
  expect(pages(skipping)).toEqual([1, 2, 3]);
  expect(skipping.references).toBe(1);
});

test('Translate All Pages reaches every page in the reading mode, Stop holds the queue', async () => {
  const recorded = fresh();
  const app = await openHarness(recorded, { shown: '1', mode: 'reading' }, 150);
  await app.waitUntil(() => app.texts().includes('[译1] Body of page 1'));
  await app.press('all-pages');
  await app.waitUntil(() => /percent:\d+/.test(status(app)));
  await app.press('stop');
  const reached = pages(recorded).length;
  await app.wait(800);
  expect(pages(recorded).length).toBe(reached);
  expect(reached).toBeLessThan(10);
  await app.press('resume');
  await app.press('all-pages');
  await app.waitUntil(() => pages(recorded).length === 10, { timeout: 15000 });
});

/** Two prose paragraphs a page, far apart: the second of page 1 runs on into the first of
 * page 2. */
function prose(page: number) {
  const block = (id: number, text: string, y: number) => ({
    id,
    text,
    x: 72,
    y,
    width: 400,
    height: 40,
    fontSize: 10,
    bold: false,
  });
  return page === 1
    ? [block(0, 'An opening paragraph.', 100), block(1, 'the end of page 1 runs on', 600)]
    : [block(0, `into page ${page} and stops.`, 100), block(1, `Closing ${page}.`, 600)];
}

test('paragraph continuation translates a paragraph broken across pages once', async () => {
  const recorded: Recorded = { ...fresh(), continuations: [] };
  const app = await openHarness(recorded, { shown: '2', continuation: '1' }, 0, prose);
  const joined = 'the end of page 1 runs on into page 2 and stops.';
  await app.waitUntil(() => recorded.translations.some((item) => item.text === joined));
  await app.waitUntil(() => app.texts().includes('[译1] Closing 2.'));
  await app.wait(200);
  const texts = recorded.translations.filter((item) => !item.cacheOnly).map((item) => item.text);
  expect(texts.filter((text) => text === joined).length).toBe(1);
  expect(texts).not.toContain('the end of page 1 runs on');
  expect(texts).not.toContain('into page 2 and stops.');
  expect(recorded.continuations).toContain('the end of page 1 runs on|into page 2 and stops.');
  const shown = app.texts();
  const tail = shown.find((text) => text.startsWith('[译1] the end'));
  const head = shown.find((text) => text.endsWith('and stops.') && !text.startsWith('['));
  expect(`${tail} ${head}`).toBe(`[译1] ${joined}`);
});
