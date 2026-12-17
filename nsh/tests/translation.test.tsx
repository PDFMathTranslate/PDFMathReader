import { describe, expect, open, test } from 'nsh/test';
import { replacePageHits, type SearchHit } from '../src/search/state';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000001';

interface Recorded {
  documents: number;
  layouts: { page: number; height: number }[];
  translations: { text: string; cacheOnly: boolean; token?: string }[];
}

/** Paragraphs of page `page` (one-based): a heading, a body paragraph, a
 * page number too short to translate and one the service fails on. */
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
      textAlign: 'justify',
    },
    { id: 2, text: `${page}`, x: 300, y: 740, width: 12, height: 10, fontSize: 10, bold: false },
    {
      id: 3,
      text: `FAIL ${page}`,
      x: 72,
      y: 160,
      width: 400,
      height: 12,
      fontSize: 10,
      bold: false,
    },
  ];
}

function backend(recorded: Recorded) {
  return {
    [`POST ${ORIGIN}/api/documents`]: () => {
      recorded.documents++;
      return { status: 201, body: { id: DOCUMENT_ID } };
    },
    [`POST ${ORIGIN}/api/layout`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as {
        documentId: string;
        page: number;
        height: number;
      };
      if (body.documentId !== DOCUMENT_ID) return { status: 404, body: { error: 'Unknown' } };
      recorded.layouts.push({ page: body.page, height: body.height });
      return { body: { engine: 'pdf-inspector', paragraphs: paragraphs(body.page) } };
    },
    [`POST ${ORIGIN}/api/translate`]: (request: {
      headers: Record<string, string>;
      body?: string | null;
    }) => {
      const body = JSON.parse(request.body ?? '{}') as {
        text: string;
        language: string;
        cacheOnly: boolean;
      };
      recorded.translations.push({
        text: body.text,
        cacheOnly: body.cacheOnly,
        token: request.headers['x-preview-token'],
      });
      if (body.cacheOnly) return { status: 204, body: '' };
      if (body.text.startsWith('FAIL')) return { status: 502, body: { error: 'Service down' } };
      return { body: { translation: `[译] ${body.text}`, key: 'k', model: 'm', cached: false } };
    },
  };
}

async function openHarness(recorded: Recorded) {
  return open('./translation-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: TOKEN }) },
    network: backend(recorded) as never,
    modules: { 'pdf-native': { 'Pdf.documentBytes': () => new Uint8Array([37, 80, 68, 70]) } },
    width: 800,
    height: 900,
  });
}

function translatedPages(recorded: Recorded): number[] {
  return [...new Set(recorded.layouts.map((layout) => layout.page))].sort((a, b) => a - b);
}

test('draws translations over the paragraphs of pages near the current one', async () => {
  const recorded: Recorded = { documents: 0, layouts: [], translations: [] };
  const app = await openHarness(recorded);
  await app.waitUntil(() =>
    [1, 2, 3, 4, 5, 6, 7].every((page) => app.texts().includes(`[译] Body of page ${page}`)),
  );
  expect(recorded.documents).toBe(1);
  expect(translatedPages(recorded)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(recorded.layouts[0]).toEqual({ page: 1, height: 792 });
  expect(app.texts()).toContain('[译] Heading 1');
  expect(app.texts()).not.toContain('[译] Body of page 8');
  expect(app.texts().some((text) => text.startsWith('[译] FAIL'))).toBe(false);
  const page1 = recorded.translations
    .filter((item) => item.text === 'Heading 1' || item.text === 'FAIL 1')
    .map((item) => `${item.text}:${item.cacheOnly}`)
    .sort();
  expect(page1).toEqual(['FAIL 1:false', 'FAIL 1:true', 'Heading 1:false', 'Heading 1:true']);
  expect(recorded.translations.some((item) => item.text === '1')).toBe(false);
  expect(recorded.translations.every((item) => item.token === TOKEN)).toBe(true);
});

test('moving the current page translates the pages around it', async () => {
  const recorded: Recorded = { documents: 0, layouts: [], translations: [] };
  const app = await openHarness(recorded);
  await app.waitUntil(() => translatedPages(recorded).length === 7);
  await app.press('current-9');
  await app.waitUntil(() => app.texts().includes('[译] Body of page 10'));
  expect(translatedPages(recorded)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  expect(recorded.documents).toBe(1);
});

test('the toggle removes every overlay and brings them back from memory', async () => {
  const recorded: Recorded = { documents: 0, layouts: [], translations: [] };
  const app = await openHarness(recorded);
  await app.waitUntil(() => app.texts().includes('[译] Body of page 1'));
  await app.press('toggle');
  expect(app.texts().some((text) => text.startsWith('[译]'))).toBe(false);
  const requests = recorded.translations.length;
  await app.press('toggle');
  await app.waitUntil(() => app.texts().includes('[译] Body of page 1'));
  expect(recorded.translations.length).toBeGreaterThanOrEqual(requests);
  expect(recorded.layouts.filter((layout) => layout.page === 1)).toHaveLength(1);
});

describe('search matches when a page is translated after the search', () => {
  const hit = (page: number, y: number, translated = false): SearchHit => ({
    page,
    rects: [{ x: 0, y, w: 10, h: 10 }],
    translated,
  });
  const all = [hit(0, 10), hit(1, 10), hit(1, 50), hit(3, 10)];

  test('the page is replaced in place and a match on another page stays current', () => {
    const merged = [hit(1, 5, true), hit(1, 50)];
    const next = replacePageHits(all, 3, 1, merged);
    expect(next.hits.map((item) => [item.page, item.rects[0].y])).toEqual([
      [0, 10],
      [1, 5],
      [1, 50],
      [3, 10],
    ]);
    expect(next.index).toBe(3);
    expect(replacePageHits(all, 0, 1, []).index).toBe(0);
  });

  test('a current match on the page keeps its place there, clamped', () => {
    expect(replacePageHits(all, 2, 1, [hit(1, 5, true), hit(1, 9, true), hit(1, 50)]).index).toBe(
      2,
    );
    expect(replacePageHits(all, 2, 1, [hit(1, 5, true)]).index).toBe(1);
    expect(replacePageHits(all, 2, 1, []).index).toBe(1);
    expect(replacePageHits([hit(1, 10)], 0, 1, []).index).toBe(-1);
    expect(replacePageHits([], -1, 2, [hit(2, 10, true)]).index).toBe(0);
  });
});
