import { expect, open, test } from 'nsh/test';

const WIDTH = 1280;
const HEIGHT = 860;
const TOOLBAR = 64;
const GUTTER = 24;
const SIDEBAR = 210;

async function openReader() {
  const app = await open('./reader-harness.tsx', {
    width: WIDTH,
    height: HEIGHT,
    platform: 'macos',
    locale: 'en-US',
  });
  await app.waitFor('id:page-1', { timeout: 20000 });
  await app.waitUntil(() => status(app).startsWith('open'), { timeout: 20000 });
  return app;
}

type App = Awaited<ReturnType<typeof openReader>>;

const status = (app: App) => app.texts().find((text) => /^(open|loading) page/.test(text)) ?? '';
const page = (app: App) => Number(/page (\d+)/.exec(status(app))?.[1] ?? 0);
const scale = (app: App) => Number(/scale ([\d.]+)/.exec(status(app))?.[1] ?? 0);
const box = (app: App, number: number) => app.layout(`id:page-${number}`)!;

test('two and four pages per row sit side by side, a gutter apart, fitted and centred', async () => {
  const app = await openReader();
  const area = app.layout('id:page-area')!;
  expect(area.width).toBe(WIDTH - SIDEBAR);
  await app.keyboard.press('mod+2');
  await app.waitUntil(() => status(app).includes('rows 2'));
  await app.waitFor('id:page-2');
  const [first, second] = [box(app, 1), box(app, 2)];
  expect(Math.abs(first.y - second.y)).toBeLessThan(1);
  expect(Math.abs(second.x - (first.x + first.width + GUTTER))).toBeLessThan(1);
  expect(Math.abs(first.width - (area.width - 3 * GUTTER) / 2)).toBeLessThan(1);
  expect(Math.abs(first.x - area.x - GUTTER)).toBeLessThan(1);
  expect(Math.abs(first.y - (area.y + TOOLBAR + GUTTER))).toBeLessThan(1);
  expect(box(app, 3).y).toBeGreaterThan(first.y + first.height);

  await app.keyboard.press('mod+3');
  await app.waitUntil(() => status(app).includes('rows 4'));
  await app.waitFor('id:page-4');
  const row = [1, 2, 3, 4].map((number) => box(app, number));
  for (const other of row) expect(Math.abs(other.y - row[0].y)).toBeLessThan(1);
  expect(Math.abs(row[0].width - (area.width - 5 * GUTTER) / 4)).toBeLessThan(1);
  expect(Math.abs(row[3].x + row[3].width - (area.x + area.width - GUTTER))).toBeLessThan(1);

  await app.keyboard.press('mod+1');
  await app.waitUntil(() => status(app).includes('rows 1'));
  await app.waitUntil(() => Math.abs(box(app, 1).width - (area.width - 2 * GUTTER)) < 1);
});

test('fit height fits a page between the toolbar and the bottom, fit width goes back', async () => {
  const app = await openReader();
  const area = app.layout('id:page-area')!;
  await app.keyboard.press('mod+9');
  await app.waitUntil(() => status(app).includes('fit height'));
  await app.waitUntil(
    () => Math.abs(box(app, 1).height - (area.height - TOOLBAR - 2 * GUTTER)) < 1,
  );
  const fitted = box(app, 1);
  expect(Math.abs(fitted.y - (area.y + TOOLBAR + GUTTER))).toBeLessThan(2);
  expect(Math.abs(fitted.x + fitted.width / 2 - (area.x + area.width / 2))).toBeLessThan(1);
  await app.keyboard.press('mod+2');
  await app.waitUntil(() => status(app).includes('rows 2'));
  expect(Math.abs(box(app, 2).height - fitted.height)).toBeLessThan(1);
  await app.keyboard.press('mod+0');
  await app.waitUntil(() => status(app).includes('fit width'));
  await app.waitUntil(() => Math.abs(box(app, 1).width - (area.width - 3 * GUTTER) / 2) < 1);
});

test('next and previous page step by row; a page on the right of its row stays current', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+2');
  await app.waitUntil(() => status(app).includes('rows 2'));
  await app.keyboard.press('mod+g');
  await app.wait(400);
  expect(page(app)).toBe(2);
  await app.keyboard.press('alt+down');
  await app.waitUntil(() => page(app) === 3);
  await app.waitUntil(() => Math.abs(box(app, 3).y - (TOOLBAR + GUTTER)) < 2, { timeout: 3000 });
  expect(Math.abs(box(app, 4).y - box(app, 3).y)).toBeLessThan(1);
  await app.keyboard.press('alt+down');
  await app.waitUntil(() => page(app) === 5);
  await app.waitUntil(() => Math.abs(box(app, 5).y - (TOOLBAR + GUTTER)) < 2, { timeout: 3000 });
  await app.keyboard.press('alt+up');
  await app.waitUntil(() => page(app) === 3);
  await app.wait(600);
  expect(page(app)).toBe(3);
});

test('last and first page land the page under the toolbar', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+down');
  await app.waitUntil(
    () => Math.abs((app.layout('id:page-12')?.y ?? -1) - (TOOLBAR + GUTTER)) < 2,
    { timeout: 3000 },
  );
  await app.wait(400);
  expect(page(app)).toBe(12);
  await app.keyboard.press('mod+up');
  await app.waitUntil(() => Math.abs((app.layout('id:page-1')?.y ?? -1) - (TOOLBAR + GUTTER)) < 2, {
    timeout: 3000,
  });
  expect(page(app)).toBe(1);
});

test('zooming keeps the current page top where it was and steps by e^0.1', async () => {
  const app = await openReader();
  await app.wheel('id:pages', { y: 1500 });
  await app.wait(300);
  const current = page(app);
  expect(current).toBeGreaterThan(1);
  const before = box(app, current);
  const fitted = scale(app);
  await app.keyboard.press('mod+minus');
  await app.waitUntil(() => status(app).includes('fit none'));
  await app.wait(600);
  expect(Math.abs(scale(app) - Math.round(fitted * Math.exp(-0.1) * 10000) / 10000)).toBeLessThan(
    0.0002,
  );
  expect(page(app)).toBe(current);
  expect(Math.abs(box(app, current).y - before.y)).toBeLessThan(3);
  expect(
    Math.abs(box(app, current).x + box(app, current).width / 2 - (before.x + before.width / 2)),
  ).toBeLessThan(2);
  await app.keyboard.press('mod+plus');
  await app.wait(600);
  expect(Math.abs(box(app, current).y - before.y)).toBeLessThan(3);
});
