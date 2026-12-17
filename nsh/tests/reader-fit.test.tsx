import { expect, open, test } from 'nsh/test';

const WIDTH = 1280;
const HEIGHT = 860;
const TOOLBAR = 64;
const GUTTER = 24;

async function openReader(storage: Record<string, string> = {}) {
  const app = await open('./reader-harness.tsx', {
    width: WIDTH,
    height: HEIGHT,
    platform: 'macos',
    locale: 'en-US',
    storage,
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
const area = (app: App) => app.layout('id:page-area')!;
/** How far down the current page the first line of the pages (under the toolbar and the top
 * gutter) is, in fractions of the page: what Electron's `applyFit` keeps. */
const lineFraction = (app: App, number: number) => {
  const frame = box(app, number);
  return (area(app).y + TOOLBAR + GUTTER - frame.y) / frame.height;
};
const fitsWidth = (app: App, number: number) =>
  Math.abs(box(app, number).width - (area(app).width - 2 * GUTTER)) < 1.5;

test('fit width follows window resizes and the sidebar, keeping the line at the top', async () => {
  const app = await openReader();
  await app.wheel('id:pages', { y: 1500 });
  await app.wait(400);
  const current = page(app);
  const before = lineFraction(app, current);
  expect(before).toBeGreaterThan(0.05);

  const wide = area(app).width;
  await app.setViewport(960, 700);
  await app.waitUntil(() => area(app).width < wide - 200);
  const narrow = area(app).width;
  await app.waitUntil(() => fitsWidth(app, current));
  await app.wait(300);
  expect(status(app)).toContain('fit width');
  expect(page(app)).toBe(current);
  expect(Math.abs(lineFraction(app, current) - before)).toBeLessThan(0.01);

  await app.keyboard.press('mod+b');
  await app.waitUntil(() => area(app).width === 960);
  expect(narrow).toBeLessThan(960);
  await app.waitUntil(() => fitsWidth(app, current));
  await app.wait(300);
  expect(page(app)).toBe(current);
  expect(Math.abs(lineFraction(app, current) - before)).toBeLessThan(0.01);

  await app.keyboard.press('mod+b');
  await app.setViewport(WIDTH, HEIGHT);
  await app.waitUntil(() => area(app).width === wide);
  await app.waitUntil(() => fitsWidth(app, current));
  await app.wait(300);
  expect(Math.abs(lineFraction(app, current) - before)).toBeLessThan(0.01);
});

test('fit height follows the window height; a manual zoom stays put', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+9');
  await app.waitUntil(() => status(app).includes('fit height'));
  const fitsHeight = () =>
    Math.abs(box(app, 1).height - (area(app).height - TOOLBAR - 2 * GUTTER)) < 1.5;
  await app.waitUntil(fitsHeight);
  await app.setViewport(WIDTH, 700);
  await app.waitUntil(() => area(app).height < HEIGHT - 100);
  await app.waitUntil(fitsHeight);
  expect(Math.abs(box(app, 1).y - (area(app).y + TOOLBAR + GUTTER))).toBeLessThan(2);

  await app.keyboard.press('mod+plus');
  await app.waitUntil(() => status(app).includes('fit none'));
  await app.wait(500);
  const zoomed = scale(app);
  const before = area(app).width;
  await app.setViewport(1000, HEIGHT);
  await app.waitUntil(() => area(app).width < before - 200);
  await app.wait(300);
  expect(scale(app)).toBe(zoomed);
});

test('zoom steps multiply by e^0.1 rounded to 4 decimals, as Electron zoomStep', async () => {
  const app = await openReader();
  const fitted = scale(app);
  let expected = fitted;
  for (let step = 0; step < 3; step++) {
    await app.keyboard.press('mod+plus');
    expected = Math.round(expected * Math.exp(0.1) * 10000) / 10000;
    await app.waitUntil(() => Math.abs(scale(app) - expected) < 0.00006);
  }
  await app.keyboard.press('mod+minus');
  expected = Math.round(expected * Math.exp(-0.1) * 10000) / 10000;
  await app.waitUntil(() => Math.abs(scale(app) - expected) < 0.00006);
});

test('the zoom field takes a percentage and ignores anything else', async () => {
  const app = await openReader();
  await app.wheel('id:pages', { y: 10 });
  await app.clear('id:zoom-field');
  await app.type('id:zoom-field', '150');
  await app.submit('id:zoom-field');
  await app.waitUntil(() => status(app).includes('fit none') && scale(app) === 1.5);
  expect(app.value('id:zoom-field')).toBe('150%');
  await app.wheel('id:pages', { y: 10 });
  await app.clear('id:zoom-field');
  await app.type('id:zoom-field', 'abc');
  await app.submit('id:zoom-field');
  await app.wait(200);
  expect(scale(app)).toBe(1.5);
  expect(app.value('id:zoom-field')).toBe('150%');
});

test('fits size the current page of a mixed document, as Electron applyFit', async () => {
  const app = await openReader({ mixed: '1' });
  await app.waitUntil(() => fitsWidth(app, 1));
  const portrait = scale(app);
  await app.keyboard.press('mod+j');
  await app.waitUntil(() => page(app) === 3);
  await app.wait(500);
  expect(scale(app)).toBe(portrait);
  await app.keyboard.press('mod+0');
  await app.waitUntil(() => fitsWidth(app, 3));
  const landscape = scale(app);
  expect(Math.abs(landscape - (portrait * 612) / 792)).toBeLessThan(0.001);
  await app.keyboard.press('mod+k');
  await app.waitUntil(() => page(app) === 5);
  await app.wait(500);
  expect(scale(app)).toBe(landscape);
  await app.keyboard.press('mod+9');
  await app.waitUntil(() => status(app).includes('fit height'));
  await app.waitUntil(
    () => Math.abs(box(app, 5).height - (area(app).height - TOOLBAR - 2 * GUTTER)) < 1.5,
  );
});

test('Fit Width and Fit Height show a toast for 1.8 s, as Electron notifyCopy', async () => {
  const app = await openReader();
  expect(app.viewStyle('id:toast')?.opacity).toBe(0);
  await app.keyboard.press('mod+9');
  await app.waitUntil(() => app.texts().includes('Fit Height'));
  expect(app.viewStyle('id:toast')?.opacity).toBe(1);
  const toast = app.layout('id:toast')!;
  const root = app.layout('id:app')!;
  expect(Math.abs(root.y + root.height - (toast.y + toast.height) - 28)).toBeLessThan(1);
  expect(Math.abs(toast.x + toast.width / 2 - (root.x + root.width / 2))).toBeLessThan(1);
  await app.keyboard.press('mod+0');
  await app.waitUntil(() => app.texts().includes('Fit Width'));
  await app.wait(1000);
  expect(app.viewStyle('id:toast')?.opacity).toBe(1);
  await app.waitUntil(() => app.viewStyle('id:toast')?.opacity === 0, { timeout: 3000 });
});

test('Control + wheel zooms about the pointer by e^(-deltaY / 100); the wheel alone scrolls', async () => {
  const app = await openReader();
  const fitted = scale(app);
  await app.wheel('id:pages', { y: 300 });
  await app.wait(300);
  expect(scale(app)).toBe(fitted);
  const current = page(app);
  await app.keyboard.down('ctrl');
  await app.hover(`id:page-${current}`);
  const before = box(app, current);
  await app.wheel(`id:page-${current}`, { y: -20 });
  const expected = Math.round(fitted * Math.exp(0.2) * 10000) / 10000;
  await app.waitUntil(
    () => status(app).includes('fit none') && Math.abs(scale(app) - expected) < 0.0002,
  );
  await app.wait(300);
  const after = box(app, current);
  const pointer = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  expect(Math.abs((pointer.y - after.y) / after.height - 0.5)).toBeLessThan(0.01);
  expect(Math.abs((pointer.x - after.x) / after.width - 0.5)).toBeLessThan(0.01);
  await app.keyboard.up('ctrl');
  await app.hover(`id:page-${current}`);
  const zoomed = scale(app);
  await app.wheel('id:pages', { y: 200 });
  await app.wait(300);
  expect(scale(app)).toBe(zoomed);
});

test('Option + wheel and Option-drag scrub the zoom and page fields', async () => {
  const app = await openReader();
  const fitted = scale(app);
  await app.wheel('id:pages', { y: 10 });
  await app.keyboard.down('alt');
  await app.hover('id:zoom-scrub');
  await app.wheel('id:zoom-scrub', { y: -80 });
  const wheeled = Math.round(fitted * Math.exp(0.12) * 10000) / 10000;
  await app.waitUntil(
    () => status(app).includes('fit none') && Math.abs(scale(app) - wheeled) < 0.0002,
  );
  expect(app.shows('id:zoom-scrub-layer')).toBe(true);
  const layer = app.layout('id:zoom-scrub-layer')!;
  const field = app.layout('id:zoom-field')!;
  expect(layer.width).toBeGreaterThanOrEqual(field.width);
  await app.drag('id:zoom-scrub-layer', { x: 36, y: 0 });
  const dragged = Math.round(wheeled * Math.exp(0.12) * 10000) / 10000;
  await app.waitUntil(() => Math.abs(scale(app) - dragged) < 0.0005);
  await app.hover('id:page-scrub');
  await app.wheel('id:page-scrub', { y: -120 });
  await app.waitUntil(() => page(app) === 4, { timeout: 3000 });
  await app.keyboard.up('alt');
});
