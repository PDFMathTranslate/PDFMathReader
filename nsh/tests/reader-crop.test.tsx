import { expect, open, test } from 'nsh/test';

async function openReader(storage: Record<string, string> = {}) {
  const app = await open('./navigation-harness.tsx', {
    storage,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  await app.waitFor('id:page-1', { timeout: 20000 });
  await app.waitUntil(() => status(app).startsWith('open'), { timeout: 20000 });
  return app;
}

type App = Awaited<ReturnType<typeof openReader>>;

const status = (app: App) => app.texts().find((text) => /^(open|loading) page/.test(text)) ?? '';
const crop = (app: App) =>
  (/crop ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)/.exec(status(app)) ?? []).slice(1).map(Number);
const ratio = (app: App) => {
  const box = app.layout('id:page-1')!;
  return (box.height - 2) / (box.width - 2);
};

test('Trim Margins and Crop More reshape every page frame; Reset Crop gives whole pages back', async () => {
  const app = await openReader();
  const whole = ratio(app);
  await app.keyboard.press('mod+shift+t');
  await app.waitUntil(() => crop(app)[0] === 0.05 && crop(app)[2] === 0.05);
  await app.keyboard.press('mod+shift+y');
  await app.waitUntil(() => crop(app)[2] === 0.075 && crop(app)[3] === 0.075);
  await app.waitUntil(() => Math.abs(ratio(app) - (whole * 0.85) / 0.9) < 0.01, { timeout: 5000 });
  const second = app.layout('id:page-2');
  if (second)
    expect(Math.abs((second.height - 2) / (second.width - 2) - ratio(app))).toBeLessThan(0.01);

  await app.keyboard.press('mod+shift+t');
  await app.waitUntil(() => crop(app).every((side) => side === 0));
  await app.waitUntil(() => Math.abs(ratio(app) - whole) < 0.01, { timeout: 5000 });
  await app.keyboard.press('mod+shift+t');
  await app.waitUntil(() => crop(app)[2] === 0.075, { timeout: 5000 });
  await app.keyboard.press('mod+shift+r');
  await app.waitUntil(() => crop(app).every((side) => side === 0));
  await app.waitUntil(() => Math.abs(ratio(app) - whole) < 0.01, { timeout: 5000 });
});

test('Adjust Crop… crops from a dragged edge and Apply keeps it', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+shift+k');
  await app.waitFor('id:crop-dialog', { timeout: 10000 });
  await app.waitFor('id:crop-handle-top', { timeout: 10000 });
  const preview = app.layout('id:crop-preview')!;
  await app.drag('id:crop-handle-top', { x: 0, y: Math.round(preview.height * 0.2) });
  await app.press('id:crop-apply');
  await app.waitUntil(() => !app.layout('id:crop-dialog'), { timeout: 5000 });
  const [left, right, top, bottom] = crop(app);
  expect(top).toBeGreaterThan(0.12);
  expect(top).toBeLessThan(0.28);
  expect(left + right + bottom).toBe(0);
});

test('Cancel leaves the crop as it was', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+shift+k');
  await app.waitFor('id:crop-handle-left', { timeout: 10000 });
  const preview = app.layout('id:crop-preview')!;
  await app.drag('id:crop-handle-left', { x: Math.round(preview.width * 0.2), y: 0 });
  await app.press('id:crop-cancel');
  await app.waitUntil(() => !app.layout('id:crop-dialog'), { timeout: 5000 });
  expect(crop(app).every((side) => side === 0)).toBe(true);
});

test('a grabbed crop edge moves 1 % per arrow and 5 % with Shift, as Electron’s handles', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+shift+k');
  await app.waitFor('id:crop-handle-top', { timeout: 10000 });
  await app.drag('id:crop-handle-top', { x: 0, y: 0 });
  await app.keyboard.press('down');
  await app.keyboard.press('down');
  await app.keyboard.press('shift+down');
  await app.keyboard.press('up');
  await app.press('id:crop-apply');
  await app.waitUntil(() => !app.layout('id:crop-dialog'), { timeout: 5000 });
  expect(crop(app)[2]).toBe(0.06);
});

test('the horizontal layout sets pages side by side and steps one page at a time', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+shift+h');
  await app.waitUntil(() => status(app).includes('horizontal'));
  await app.waitFor('id:page-2', { timeout: 10000 });
  const [first, second] = [app.layout('id:page-1')!, app.layout('id:page-2')!];
  expect(Math.abs(first.y - second.y)).toBeLessThan(1);
  expect(second.x).toBeGreaterThan(first.x + first.width);

  await app.keyboard.press('alt+right');
  await app.waitUntil(() => status(app).startsWith('open page 2 '), { timeout: 5000 });
  const area = app.layout('id:page-area')!;
  await app.waitUntil(
    () => {
      const box = app.layout('id:page-2');
      return !!box && box.x >= area.x && box.x + box.width <= area.x + area.width + 1;
    },
    { timeout: 5000 },
  );

  await app.keyboard.press('mod+shift+v');
  await app.waitUntil(() => status(app).includes('vertical'));
  await app.waitUntil(() => status(app).startsWith('open page 2 '), { timeout: 5000 });
  const top = app.layout('id:page-2')!;
  const below = app.layout('id:page-3');
  if (below) expect(below.y).toBeGreaterThan(top.y + top.height);
});

test('a default page crop applies to a document opened without one', async () => {
  const app = await openReader({
    preferences: JSON.stringify({
      defaultPageCropEnabled: true,
      defaultPageCropX: 0.2,
      defaultPageCropY: 0.1,
    }),
  });
  await app.waitUntil(() => {
    const [left, right, top, bottom] = crop(app);
    return left === 0.1 && right === 0.1 && top === 0.05 && bottom === 0.05;
  });
});

const scaleOf = (app: App) => Number(/scale ([\d.]+)/.exec(status(app))?.[1] ?? 0);
/** The harness's pinch point, in page-area points. */
const PINCH = { x: 500, y: 300 };

/** The scale once the fit has settled: the same for half a second. */
async function settledScale(app: App): Promise<number> {
  let last = -1;
  for (;;) {
    await app.wait(500);
    const scale = scaleOf(app);
    if (scale === last) return scale;
    last = scale;
  }
}

test('a pinch previews the zoom and lays it out at the end with the point under the fingers', async () => {
  const app = await openReader();
  const before = await settledScale(app);
  const area = app.layout('id:page-area')!;
  const page = app.layout('id:page-1')!;
  const xPt = (area.x + PINCH.x - page.x - 1) / before;
  const yPt = (area.y + PINCH.y - page.y - 1) / before;

  await app.keyboard.press('mod+shift+p');
  await app.keyboard.press('mod+shift+m');
  await app.keyboard.press('mod+shift+m');
  expect(scaleOf(app)).toBe(before);
  await app.keyboard.press('mod+shift+e');
  await app.waitUntil(() => Math.abs(scaleOf(app) - before * 1.5625) < 0.01, { timeout: 5000 });
  await app.waitUntil(
    () => {
      const after = app.layout('id:page-1');
      if (!after) return false;
      const scale = scaleOf(app);
      return (
        Math.abs(after.y + 1 + yPt * scale - (area.y + PINCH.y)) < 2 &&
        Math.abs(after.x + 1 + xPt * scale - (area.x + PINCH.x)) < 2
      );
    },
    { timeout: 5000 },
  );
});

test('a pinch that stops without an end is laid out once it has been still', async () => {
  const app = await openReader();
  const before = await settledScale(app);
  await app.keyboard.press('mod+shift+p');
  await app.keyboard.press('mod+shift+m');
  await app.waitUntil(() => Math.abs(scaleOf(app) - before * 1.25) < 0.01, { timeout: 5000 });
});

test('in the horizontal layout a pinch keeps the point under the fingers too', async () => {
  const app = await openReader();
  await app.keyboard.press('mod+shift+h');
  await app.waitUntil(() => status(app).includes('horizontal'));
  const before = await settledScale(app);
  const area = app.layout('id:page-area')!;
  const page = app.layout('id:page-1')!;
  const xPt = (area.x + PINCH.x - page.x - 1) / before;
  const yPt = (area.y + PINCH.y - page.y - 1) / before;
  await app.keyboard.press('mod+shift+p');
  await app.keyboard.press('mod+shift+m');
  expect(scaleOf(app)).toBe(before);
  await app.keyboard.press('mod+shift+e');
  await app.waitUntil(() => Math.abs(scaleOf(app) - before * 1.25) < 0.01, { timeout: 5000 });
  await app.waitUntil(
    () => {
      const after = app.layout('id:page-1');
      if (!after) return false;
      const scale = scaleOf(app);
      return (
        Math.abs(after.y + 1 + yPt * scale - (area.y + PINCH.y)) < 2 &&
        Math.abs(after.x + 1 + xPt * scale - (area.x + PINCH.x)) < 2
      );
    },
    { timeout: 5000 },
  );
});
