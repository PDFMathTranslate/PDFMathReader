import { expect, open, test } from 'nsh/test';

/** Show translations over the original on a scanned kernel page: a covered copy is made once and
 * reused; a page whose text is not part of an image is left as it is. With `--target macos` the
 * plain and covered pages are saved as `.shots/cover-original.png`. */
test('a scanned kernel page gets its paper laid under the translation', async () => {
  const app = await open('./cover-harness.tsx', { width: 760, height: 360, platform: 'macos' });
  await app.waitUntil(() => !app.texts().includes('working'), { timeout: 20000 });
  expect(app.texts()).toContain('covered=true stable=true text-only-kept=true');
  await app.wait(800);
  await app.screenshot('.shots/cover-original.png').catch(() => undefined);
});
