import { expect, open, test } from 'nsh/test';

const TOOLBAR = 64;
const GUTTER = 24;

/** Fit Width and Fit Height at two window sizes, with and without the sidebar, as screenshots in
 * `.shots/fit-*.png` (`--target macos`); the page sizes are checked on every target. */
test('fit width and fit height at two window sizes', async () => {
  const app = await open('./reader-harness.tsx', {
    width: 1200,
    height: 850,
    platform: 'macos',
    locale: 'en-US',
    // The test's window is not the active one in the VM: with Reduce resource usage on, the
    // reader would let the page images go after a second, as Electron does.
    storage: { preferences: JSON.stringify({ reduceResourceUsage: false }) },
  });
  await app.waitFor('id:page-1', { timeout: 20000 });
  await app.waitUntil(() => app.texts().some((text) => text.startsWith('open page')), {
    timeout: 20000,
  });
  const area = () => app.layout('id:page-area')!;
  const page = () => app.layout('id:page-1')!;
  const shot = (name: string) => app.screenshot(`.shots/fit-${name}.png`).catch(() => undefined);
  const fitsWidth = () => Math.abs(page().width - (area().width - 2 * GUTTER)) < 1.5;
  const fitsHeight = () => Math.abs(page().height - (area().height - TOOLBAR - 2 * GUTTER)) < 1.5;

  for (const [width, height] of [
    [1200, 850],
    [820, 600],
  ]) {
    await app.setViewport(width, height);
    await app.keyboard.press('mod+0');
    await app.waitUntil(fitsWidth);
    await app.wait(400);
    await shot(`width-${width}x${height}`);
    await app.keyboard.press('mod+b');
    await app.waitUntil(() => Math.abs(area().width - width) < 1);
    await app.waitUntil(fitsWidth);
    await app.wait(400);
    await shot(`width-${width}x${height}-nosidebar`);
    await app.keyboard.press('mod+b');
    await app.keyboard.press('mod+9');
    await app.waitUntil(fitsHeight);
    await app.wait(400);
    await shot(`height-${width}x${height}`);
    expect(fitsHeight()).toBe(true);
  }
});
