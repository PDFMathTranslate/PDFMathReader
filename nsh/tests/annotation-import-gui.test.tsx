import { expect, open, test } from 'nsh/test';

/** The Annotations tab of a paper whose PDF brought another reader's highlights and note, as
 * `.shots/annotation-import-sidebar.png` (`--target macos`). */
test('imported highlights and notes are listed in the Annotations tab', async () => {
  const app = await open('./native-annotated-app.tsx', {
    storage: {
      preferences: JSON.stringify({ reduceResourceUsage: false, documentOpenMode: 'manual' }),
    },
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  await app.waitFor('id:page-1', { timeout: 20000 });
  await app.waitFor('text:Annotations');
  await app.wait(1500);
  await app.press('text:Annotations');
  await app.waitUntil(() => app.texts().includes('Check the sample size.'));
  const texts = app.texts();
  expect(texts).toContain('Key idea: a weighted average of controls.');
  expect(texts).toContain('Synthetic control.');
  await app.wait(1500);
  await app.screenshot('.shots/annotation-import-sidebar.png').catch(() => undefined);
});
