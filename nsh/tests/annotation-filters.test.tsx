import { expect, open, test } from 'nsh/test';

/** Electron's annotation filter panel, opened under the Filter button of the Annotations tab: its
 * Type select narrows the list, Reset filters appears while a filter is set and clears it. */
test('the filter panel opens under Filter, filters by type and resets', async () => {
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
  await app.press('text:Annotations');
  await app.waitUntil(() => app.texts().includes('Check the sample size.'));
  expect(app.texts()).toContain('Key idea: a weighted average of controls.');

  await app.press('id:annotation-browser-filter');
  await app.waitFor('id:annotation-browser-filters');
  expect(app.texts()).toContain('From');
  expect(app.texts()).toContain('To');
  expect(app.texts()).not.toContain('Reset filters');

  await app.press('id:annotation-browser-filter-kind');
  await app.waitUntil(() => app.menu() !== null);
  await app.chooseMenuItem('Comment');
  await app.waitUntil(() => !app.texts().includes('Key idea: a weighted average of controls.'));
  expect(app.texts()).toContain('Check the sample size.');
  expect(app.texts()).toContain('Reset filters');

  await app.press('id:annotation-browser-reset');
  await app.waitUntil(() => app.texts().includes('Key idea: a weighted average of controls.'));
  expect(app.texts()).not.toContain('Reset filters');

  await app.press('id:annotation-browser-filter');
  await app.waitUntil(() => !app.texts().includes('From'));
}, 60_000);
