import { expect, open, test } from 'nsh/test';
import { samplePdf } from './sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const WIDTH = 1280;
const HEIGHT = 860;
const TOOLBAR = 64;

const NETWORK = {
  [`POST ${ORIGIN}/api/translate-batch`]: (request: { body?: string | null }) => {
    const body = JSON.parse(request.body ?? '{}') as { items?: { text: string }[] };
    return { body: { results: (body.items ?? []).map((item) => ({ translation: item.text })) } };
  },
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

/** Twelve pages of 40 lines; page 3 has `needle` near its top and near its bottom. */
const PAPER = samplePdf(
  Array.from({ length: 12 }, (_, page) =>
    Array.from({ length: 40 }, (_, line) =>
      page === 2 && (line === 1 || line === 38)
        ? `Line ${line + 1} with the needle in it.`
        : `Page ${page + 1} line ${line + 1} of plain body text.`,
    ),
  ),
);

async function openPaper() {
  const app = await open('../App.tsx', {
    storage: { backend: BACKEND },
    network: NETWORK as never,
    width: WIDTH,
    height: HEIGHT,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'long.pdf', type: 'application/pdf', data: PAPER }]);
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1', { timeout: 20000 });
  return app;
}

type App = Awaited<ReturnType<typeof openPaper>>;

const visibleTop = TOOLBAR;
const revealLine = TOOLBAR + 0.35 * (HEIGHT - TOOLBAR);

function inView(app: App, selector: string) {
  const box = app.layout(selector);
  return !!box && box.y >= visibleTop && box.y + box.height <= HEIGHT;
}

test('search puts the current match 35% down the pages, on its page or the same one', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+f');
  await app.type('id:search-field', 'needle');
  await app.waitUntil(() => app.texts().includes('Found on 1 pages'), { timeout: 15000 });
  await app.waitUntil(() => inView(app, 'id:search-current'), { timeout: 5000 });
  expect(Math.abs(app.layout('id:search-current')!.y - revealLine)).toBeLessThan(4);
  expect(app.texts()).toContain('Page 3 of 12');

  const pageTop = () => app.layout('id:page-3')?.y ?? 0;
  const first = pageTop();
  await app.press('id:search-next');
  await app.waitUntil(() => Math.abs(pageTop() - first) > 4, { timeout: 5000 });
  await app.waitUntil(() => inView(app, 'id:search-current'), { timeout: 5000 });
  expect(Math.abs(app.layout('id:search-current')!.y - revealLine)).toBeLessThan(4);
});

test('pages wider than the page area scroll sideways instead of being cut off', async () => {
  const app = await openPaper();
  for (let step = 0; step < 15; step++) await app.keyboard.press('mod+plus');
  const area = app.layout('id:page-area')!;
  const page = app.layout('id:page-1')!;
  expect(page.width).toBeGreaterThan(area.width + 200);
  expect(app.layout('id:pages')!.width).toBeGreaterThan(page.width);
  const before = page.x;
  await app.scroll('id:pages-across', -2000);
  const left = app.layout('id:page-1')!.x;
  expect(left).toBeGreaterThan(before);
  expect(Math.abs(left - (area.x + 24))).toBeLessThan(2);
  await app.scroll('id:pages-across', 4000);
  const right = app.layout('id:page-1')!;
  expect(Math.abs(right.x + right.width - (area.x + area.width - 24))).toBeLessThan(2);
  const top = right.y;
  await app.scroll('id:pages', 400);
  expect(app.layout('id:page-1')!.y).toBeLessThan(top - 300);
});

test('the thumbnail list follows the page the reader shows', async () => {
  const app = await openPaper();
  const list = app.layout('id:thumbnails')!;
  const shown = () => {
    const label = app.texts().find((text) => /^Page \d+ of 12$/.test(text));
    return Number(label?.split(' ')[1] ?? 0);
  };
  const followed = (page: number) => {
    const thumb = app.layout(`id:thumbnail-${page}`);
    return (
      app.accessibility(`id:thumbnail-${page}`)?.selected === true &&
      !!thumb &&
      thumb.y >= list.y - 1 &&
      thumb.y + thumb.height <= list.y + list.height + 1
    );
  };
  await app.wheel('id:pages', { y: 13000 });
  await app.wait(200);
  expect(shown()).toBeGreaterThan(7);
  await app.waitUntil(() => followed(shown()), { timeout: 5000 });
  await app.wheel('id:pages', { y: -13000 });
  await app.wait(200);
  expect(shown()).toBeLessThan(4);
  await app.waitUntil(() => followed(shown()), { timeout: 5000 });
});

test('dragging a selection near the bottom edge scrolls the pages', async () => {
  const app = await openPaper();
  const page = app.layout('id:page-1')!;
  const surface = app.layout('id:text-surface-1')!;
  const middle = surface.y + surface.height / 2;
  await app.dragAndHold('id:text-surface-1', { x: 0, y: HEIGHT - 10 - middle });
  await app.wait(600);
  const moved = app.layout('id:page-1')!.y;
  await app.drop();
  expect(moved).toBeLessThan(page.y - 40);
  expect(app.count('id:selection-rect')).toBeGreaterThan(0);
});
