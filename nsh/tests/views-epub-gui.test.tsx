import { open, test } from 'nsh/test';

const BOOK = new URL(
  '../.shots/epub-style-sample.epub',
  import.meta.url.replace(/^asset:/, 'file://'),
).href;

test('the style sample book opens as Electron prints it (screenshot)', async () => {
  const app = await open('../App.tsx', {
    storage: {
      preferences: JSON.stringify({ documentOpenMode: 'original', reduceResourceUsage: false }),
    },
    width: 1280,
    height: 900,
    platform: 'macos',
    locale: 'en-US',
  });
  await app.waitFor('id:library', { timeout: 20000 });
  await app.dropFiles('id:app', [BOOK]);
  await app.waitFor('id:page-image-1', { timeout: 60000 });
  await app.wait(1500);
  await app.screenshot('.shots/views-epub-style.png');
});
