import { expect, open, test } from 'nsh/test';
import { samplePdf } from './sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000011';

const PAPER = samplePdf(
  Array.from({ length: 6 }, (_, page) =>
    Array.from({ length: 40 }, (_, line) => `Page ${page + 1} line ${line + 1} of body text.`),
  ),
);

/** On page 1: a one-line box whose translation is far too long for it even at the smallest
 * font, and one whose translation fits; the other pages have none. */
const PARAGRAPHS = [
  { id: 0, text: 'long', x: 72, y: 80, width: 220, height: 14, fontSize: 12, bold: false },
  { id: 1, text: 'short', x: 72, y: 140, width: 220, height: 14, fontSize: 12, bold: false },
];

const LONG = Array.from({ length: 30 }, (_, n) => `第 ${n + 1} 句很长的译文。`).join('');

function network(delays: { cache: number; live: number }) {
  return {
    [`POST ${ORIGIN}/api/documents`]: { status: 201, body: { id: DOCUMENT_ID } },
    [`POST ${ORIGIN}/api/layout`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as { page: number };
      return {
        body: { engine: 'pdf-inspector', paragraphs: body.page <= 1 ? PARAGRAPHS : [] },
      };
    },
    [`POST ${ORIGIN}/api/references-start`]: { body: { page: null } },
    [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as { text: string; cacheOnly: boolean };
      if (body.cacheOnly) return { status: 204, body: '', delay: delays.cache };
      return {
        headers: { 'x-translation-service': 'stub', 'x-translation-outcome': 'success' },
        body: {
          translation: body.text === 'long' ? LONG : '短译文',
          key: 'k',
          model: 'stub',
          cached: false,
        },
        delay: delays.live,
      };
    },
    [`POST ${ORIGIN}/*`]: { body: {} },
    [`GET ${ORIGIN}/*`]: { body: {} },
  };
}

async function openPaper(delays = { cache: 0, live: 0 }, layout?: Record<string, unknown>) {
  const app = await open('../App.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ reduceResourceUsage: false }),
      ...(layout ? { 'last-layout': JSON.stringify(layout) } : {}),
    },
    network: network(delays) as never,
    width: 1200,
    height: 850,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'paper.pdf', type: 'application/pdf', data: PAPER }]);
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1', { timeout: 20000 });
  return app;
}

test('a wheel over an overflowing translation scrolls its text, then the pages', async () => {
  const app = await openPaper();
  await app.waitFor('id:translation-0', { timeout: 20000 });
  await app.waitFor('id:translation-1', { timeout: 20000 });
  await app.wait(800);
  const text = () => app.layout('id:translation-0')!.y;
  const page = () => app.layout('id:page-1')!.y;
  const fits = () => app.layout('id:translation-1')!.y - page();
  const fitTop = fits();
  const start = page();
  await app.hover('id:translation-box-1');
  await app.wait(300);
  await app.wheel('id:translation-box-1', { y: 60 });
  await app.waitUntil(() => page() < start - 30, { timeout: 3000 });
  expect(Math.abs(fits() - fitTop) < 1).toBe(true);
  await app.wait(300);
  const textTop = text();
  const pageTop = page();
  await app.hover('id:translation-box-0');
  await app.wait(300);
  await app.wheel('id:translation-box-0', { y: 10 });
  await app.waitUntil(() => text() < textTop - 5, { timeout: 3000 });
  expect(page()).toBe(pageTop);
  await app.wheel('id:translation-box-0', { y: 600 });
  await app.waitUntil(() => page() < pageTop - 100, { timeout: 3000 });
});

test('in the horizontal layout the wheel scrolls an overflowing translation, then the pages', async () => {
  const app = await openPaper(undefined, { direction: 'horizontal', fit: 'width', pagesPerRow: 1 });
  await app.waitFor('id:translation-0', { timeout: 20000 });
  await app.wait(800);
  const text = () => app.layout('id:translation-0')!;
  const page = () => app.layout('id:page-1')!;
  const textTop = text().y;
  const pageAt = page();
  await app.hover('id:translation-box-0');
  await app.wait(300);
  await app.wheel('id:translation-box-0', { y: 10 });
  await app.waitUntil(() => text().y < textTop - 5, { timeout: 3000 });
  expect(page().y).toBe(pageAt.y);
  await app.wheel('id:translation-box-0', { x: 120 });
  await app.waitUntil(() => page().x < pageAt.x - 60, { timeout: 3000 });
  const across = page();
  await app.wheel('id:translation-box-0', { y: 600 });
  await app.waitUntil(() => page().y < across.y - 100, { timeout: 3000 });
});

test('the page bar is grey while only the cache is read, and the accent once the service is asked', async () => {
  const app = await openPaper({ cache: 1500, live: 2500 });
  await app.waitFor('id:page-progress-cache-1', { timeout: 20000 });
  await app.waitFor('id:page-progress-live-1', { timeout: 20000 });
  await app.waitUntil(() => app.texts().some((text) => text === '短译文'), { timeout: 20000 });
});

const MATH_ORIGIN = ORIGIN;

function mathNetwork() {
  const state = (id: string) => ({ id, label: id, installed: true, available: true, version: '1' });
  return {
    [`GET ${MATH_ORIGIN}/api/engines`]: {
      body: {
        uv: { available: true, path: '/uv', version: 'uv 0.13' },
        engines: [state('pdf_inspector'), state('pdf_math_fast'), state('pdf_math_precise')],
      },
    },
    [`POST ${MATH_ORIGIN}/api/documents`]: { status: 201, body: { id: DOCUMENT_ID } },
    [`POST ${MATH_ORIGIN}/api/math-page*`]: (request: { body?: string | null }) => {
      const body = JSON.parse(request.body ?? '{}') as { cacheOnly: boolean };
      if (body.cacheOnly) return { status: 204, body: '' };
      return {
        headers: {
          'content-type': 'application/pdf',
          'x-layout-key': 'layout-1',
          'x-translation-cache': 'miss',
          'x-translation-model': 'stub',
        },
        body: '%PDF-1.4 translated',
      };
    },
    [`GET ${MATH_ORIGIN}/api/math-progress/*`]: {
      body: { stage: 'Translate', completed: 1, total: 4, percent: null },
    },
    [`GET ${MATH_ORIGIN}/api/math-layout/layout-1`]: {
      body: {
        paragraphs: [
          {
            id: 'fast-1-0',
            page: 1,
            text: 'Synthetic control methods.',
            translation: '合成控制法。',
            sourceBox: { x: 72, y: 52, width: 300, height: 14 },
            translatedBox: { x: 72, y: 50, width: 200, height: 18 },
          },
          {
            id: 'fast-1-1',
            page: 1,
            text: 'x = y',
            translation: 'x = y',
            sourceBox: { x: 72, y: 90, width: 60, height: 14 },
          },
        ],
      },
    },
    [`POST ${MATH_ORIGIN}/*`]: { body: {} },
    [`GET ${MATH_ORIGIN}/*`]: { body: {} },
  };
}

test('comparison mode makes each changed kernel block a button with a halo that flips it', async () => {
  const app = await open('./engines-harness.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ interactionMode: 'comparison' }),
    },
    network: mathNetwork() as never,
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
        'Pdf.importTranslatedPage': () => ({
          id: 'translated012345',
          title: '',
          pages: [{ width: 612, height: 792 }],
        }),
      },
    },
    width: 760,
    height: 900,
    platform: 'macos',
  });
  await app.waitUntil(() => app.texts().some((text) => text.includes('pdf_math_fast=yes')));
  await app.press('engine-fast');
  await app.press('mode-comparison');
  await app.waitUntil(() => app.count('id:math-page-1') === 1, { timeout: 10000 });
  await app.waitFor('id:math-block-fast-1-0', { timeout: 5000 });
  expect(app.count('id:math-block-fast-1-1')).toBe(0);
  const block = app.layout('id:math-block-fast-1-0')!;
  expect(Math.abs(block.width - 300 * 0.75) < 1).toBe(true);
  expect(Math.abs(block.height - 18 * 0.75) < 1).toBe(true);
  await app.hover('id:math-block-fast-1-0');
  await app.keyboard.press('mod+c');
  await app.waitUntil(() => app.clipboard() === '合成控制法。', { timeout: 3000 });
  expect(app.count('id:math-block-original-fast-1-0')).toBe(0);
  await app.press('id:math-block-fast-1-0');
  await app.waitFor('id:math-block-original-fast-1-0', { timeout: 5000 });
  await app.waitFor('id:math-block-refocus-fast-1-0', { timeout: 2000 });
  await app.waitUntil(() => app.count('id:math-block-refocus-fast-1-0') === 0, { timeout: 3000 });
  await app.keyboard.press('mod+c');
  await app.waitUntil(() => app.clipboard() === 'Synthetic control methods.', { timeout: 3000 });
  await app.wait(700);
  await app.press('id:math-block-fast-1-0');
  await app.waitUntil(() => app.count('id:math-block-original-fast-1-0') === 0);
});
