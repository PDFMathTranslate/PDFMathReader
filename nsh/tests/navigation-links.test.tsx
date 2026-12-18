import { expect, open, test } from 'nsh/test';
import { ownUserData } from './user-data';
import { detectTextLinks } from '../src/navigation/text-links';
import { LINK_TOPS, linkedPdf, TEXT_URLS } from './navigation-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const TOOLBAR = 64;
const GUTTER = 24;
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

/** Three paragraphs a page, as `/api/layout` gives them: line 20 of a page (its top about 331 pt
 * down) falls in the second. */
const LAYOUT = [
  { id: 1, y: 20, height: 280 },
  { id: 2, y: 320, height: 120 },
  { id: 3, y: 460, height: 300 },
];

/** A backend that lays every page out as `LAYOUT` and translates each paragraph. */
const TRANSLATING = {
  [`POST ${ORIGIN}/api/documents`]: { status: 201, body: { id: 'doc-1' } },
  [`POST ${ORIGIN}/api/layout`]: (request: { body?: string | null }) => {
    const { page } = JSON.parse(request.body ?? '{}') as { page: number };
    return {
      body: {
        engine: 'pdf-inspector',
        paragraphs: LAYOUT.map((paragraph) => ({
          ...paragraph,
          text: `Body ${page}.${paragraph.id}`,
          x: 72,
          width: 400,
          fontSize: 12,
          bold: false,
        })),
      },
    };
  },
  [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
    const { text } = JSON.parse(request.body ?? '{}') as { text: string };
    return { body: { translation: `[译] ${text}`, key: 'k', model: 'm', cached: false } };
  },
  ...NETWORK,
};

async function openPaper(network: object = NETWORK) {
  const app = await open('../App.tsx', {
    modules: ownUserData(),
    storage: { backend: BACKEND, preferences: JSON.stringify({ autoHideHeader: false }) },
    network: network as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'linked.pdf', type: 'application/pdf', data: linkedPdf() }]);
  await app.keyboard.press('mod+o');
  await app.waitFor(`id:link-1-${LINK_TOPS.named}-72`, { timeout: 20000 });
  return app;
}

type App = Awaited<ReturnType<typeof openPaper>>;

function pageAtTop(app: App, index: number): boolean {
  const box = app.layout(`id:page-${index + 1}`);
  return !!box && Math.abs(box.y - (TOOLBAR + GUTTER)) < 2;
}

test('DOIs, web addresses and arXiv identifiers in the text are found as Electron finds DOIs', () => {
  const text = 'A doi:10.1000/x1 (see https://ex.org/a_(b)), arXiv:2101.01234.\nwww.ex.org/p.';
  expect(detectTextLinks(text).map((range) => range.url)).toEqual([
    'https://doi.org/10.1000/x1',
    'https://ex.org/a_(b)',
    'https://arxiv.org/abs/2101.01234',
    'https://www.ex.org/p',
  ]);
  const wrapped = 'at https://doi.org/10.1000/\nabc.def end';
  expect(detectTextLinks(wrapped)).toEqual([
    { start: 3, end: wrapped.indexOf(' end'), url: 'https://doi.org/10.1000/abc.def' },
  ]);
  expect(detectTextLinks('no links here, 10.5 apples')).toEqual([]);
});

test('links written in the page text open in the browser, a wrapped one from both lines', async () => {
  const app = await openPaper();
  await app.keyboard.press('pagedown');
  await app.waitUntil(() => pageAtTop(app, 1), { timeout: 5000 });
  await app.waitFor(`label:${TEXT_URLS.doi}`, { timeout: 10000 });
  for (const url of [TEXT_URLS.doi, TEXT_URLS.web, TEXT_URLS.arxiv]) {
    await app.press(`label:${url}`);
    await app.waitUntil(() => app.openedUrls().includes(url));
  }
  expect(app.count(`label:${TEXT_URLS.wrapped}`)).toBe(2);
  await app.press(`label:${TEXT_URLS.wrapped} >> nth=1`);
  await app.waitUntil(() => app.openedUrls().includes(TEXT_URLS.wrapped));
  expect(pageAtTop(app, 1)).toBe(true);
});

test('a quick link joins a search result with where the search began, both ways', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+f');
  await app.waitFor('id:search-field', { timeout: 5000 });
  await app.press('text:Exact');
  await app.type('id:search-field', 'Page 4 line 20.');
  await app.waitFor('text:Found on 1 pages', { timeout: 8000 });
  await app.waitUntil(() => (app.layout('id:page-4')?.y ?? 1e9) < 400, { timeout: 8000 });
  await app.waitFor('text:Return to page 1', { timeout: 5000 });
  await app.waitUntil(() => app.viewStyle('id:quick-link-create')?.opacity === 1, {
    timeout: 5000,
  });
  await app.press('id:quick-link-create');
  await app.waitUntil(() => pageAtTop(app, 0), { timeout: 5000 });
  await app.waitUntil(() => !app.shows('id:search-field'), { timeout: 5000 });
  await app.waitUntil(
    () => Object.keys(app.storage()).some((key) => key.startsWith('document-quick-links:')),
    { timeout: 5000 },
  );
  const key = Object.keys(app.storage()).find((name) => name.startsWith('document-quick-links:'))!;
  const [link] = JSON.parse(app.storage()[key]) as {
    origin: { page: number };
    result: { page: number; box: { y: number } };
  }[];
  expect(link.origin.page).toBe(1);
  expect(link.result.page).toBe(4);

  await app.waitFor('id:quick-link-1-origin', { timeout: 5000 });
  await app.press('id:quick-link-1-origin');
  await app.waitUntil(
    () => {
      const page = app.layout('id:page-4');
      if (!page) return false;
      const paragraph = page.y + 1 + link.result.box.y * ((page.width - 2) / 612);
      return Math.abs(paragraph - (TOOLBAR + 0.35 * (860 - TOOLBAR))) < 40;
    },
    { timeout: 5000 },
  );
  expect(app.viewStyle('id:reference-return')?.opacity).toBe(0);
  await app.press('id:quick-link-4-result');
  await app.waitUntil(() => (app.layout('id:page-1')?.y ?? -1e9) > TOOLBAR - 400, {
    timeout: 5000,
  });
});

test("a quick link snaps to the translation layout's paragraphs and keeps their ids", async () => {
  const app = await openPaper(TRANSLATING);
  for (const page of [1, 2, 3]) {
    await app.keyboard.press('pagedown');
    await app.waitUntil(() => pageAtTop(app, page), { timeout: 5000 });
  }
  await app.waitUntil(() => app.texts().includes('[译] Body 4.2'), { timeout: 15000 });
  await app.keyboard.press('home');
  await app.waitUntil(() => pageAtTop(app, 0), { timeout: 5000 });
  await app.keyboard.press('mod+f');
  await app.waitFor('id:search-field', { timeout: 5000 });
  await app.press('text:Exact');
  await app.type('id:search-field', 'Body 4.2');
  await app.waitFor('text:Found on 1 pages', { timeout: 8000 });
  await app.waitUntil(() => app.viewStyle('id:quick-link-create')?.opacity === 1, {
    timeout: 5000,
  });
  await app.press('id:quick-link-create');
  await app.waitUntil(
    () => Object.keys(app.storage()).some((key) => key.startsWith('document-quick-links:')),
    { timeout: 5000 },
  );
  const key = Object.keys(app.storage()).find((name) => name.startsWith('document-quick-links:'))!;
  const [link] = JSON.parse(app.storage()[key]) as {
    origin: { page: number; blockId?: string; box: { y: number } };
    result: { page: number; blockId?: string; box: { y: number; height: number } };
  }[];
  expect(link.origin.blockId).toBe('1');
  expect(link.result.blockId).toBe('2');
  expect(link.result.box.y).toBe(320);
  expect(link.result.box.height).toBe(120);
});

test('with paragraph gaps optimized, a link and the saved position still mean the same point', async () => {
  const app = await open('../App.tsx', {
    modules: ownUserData(),
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ autoHideHeader: false, optimizeParagraphGaps: true }),
    },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'linked.pdf', type: 'application/pdf', data: linkedPdf() }]);
  await app.keyboard.press('mod+o');
  await app.waitFor(`id:link-1-${LINK_TOPS.named}-72`, { timeout: 20000 });
  await app.waitUntil(
    () => {
      const page = app.layout('id:page-1');
      return !!page && (page.height - 2) / (page.width - 2) < 792 / 612 - 0.05;
    },
    { timeout: 10000 },
  );
  await app.press(`id:link-1-${LINK_TOPS.direct}-72`);
  await app.waitUntil(
    () => {
      const saved = JSON.parse(app.storage()['document-session'] ?? '{"documents":[]}') as {
        documents: { view: { page: number; offsetY: number } }[];
      };
      const view = saved.documents[0]?.view;
      return view?.page === 3 && Math.abs(view.offsetY * 792 - 492) < 3;
    },
    { timeout: 8000 },
  );
});

test("an earlier build's quick links move to Electron's store under the annotation key", async () => {
  const first = await openPaper();
  const [entry] = JSON.parse(first.storage()['library']) as { id: string }[];
  const box = { x: 72, y: 320, width: 400, height: 120 };
  const legacy = [
    {
      id: 'q1',
      origin: { page: 0, blockId: 'p:1', box },
      result: { page: 3, blockId: 'm:2', box },
    },
  ];
  const app = await open('../App.tsx', {
    modules: ownUserData(),
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ autoHideHeader: false }),
      [`quick-links:${entry.id}`]: JSON.stringify(legacy),
    },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'linked.pdf', type: 'application/pdf', data: linkedPdf() }]);
  await app.keyboard.press('mod+o');
  await app.waitFor('id:quick-link-1-origin', { timeout: 20000 });
  await app.waitUntil(() => !!app.storage()[`document-quick-links:${entry.id}`], {
    timeout: 5000,
  });
  const [link] = JSON.parse(app.storage()[`document-quick-links:${entry.id}`]) as {
    origin: { page: number; blockId: string };
    result: { page: number; blockId: string };
  }[];
  expect(link.origin).toMatchObject({ page: 1, blockId: '1' });
  expect(link.result).toMatchObject({ page: 4, blockId: '2' });
  expect(app.storage()[`quick-links:${entry.id}`]).toBeUndefined();
});
