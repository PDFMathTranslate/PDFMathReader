import { expect, open, test } from 'nsh/test';

test('the translated PDF draws Ultra-fast paragraph translations over the original page', async () => {
  const app = await open('./translated-pdf-harness.tsx', {
    width: 820,
    height: 560,
    platform: 'macos',
  });
  await app.waitFor('id:translated-page', { timeout: 20000 });
  expect(app.texts()).toContain('2 pages: paper-translated.pdf');
  await app.wait(500);
  await app.screenshot('.shots/translated-pdf.png');
});
