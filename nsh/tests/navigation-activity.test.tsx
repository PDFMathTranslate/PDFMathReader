import { expect, open, test } from 'nsh/test';
import { ownUserData } from './user-data';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const RELEASE_API = 'https://api.github.com/repos/PDFMathTranslate/PDFMathReader/releases/latest';
const RELEASE_PAGE = 'https://github.com/PDFMathTranslate/PDFMathReader/releases/tag/v9.9.9';

async function openReader(preferences: Record<string, unknown> = {}) {
  const app = await open('./navigation-harness.tsx', {
    modules: ownUserData(),
    storage: { preferences: JSON.stringify(preferences) },
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  await app.waitFor('id:page-image-1', { timeout: 20000 });
  return app;
}

test('with Reduce resource usage, an inactive window lets the page images go after a second', async () => {
  const app = await openReader();
  await app.setLifecycle('inactive');
  await app.wait(400);
  expect(app.count('id:page-image-1')).toBe(1);
  await app.waitFor('id:page-image-1', { state: 'gone', timeout: 3000 });
  expect(app.shows('id:page-1')).toBe(true);
  await app.setLifecycle('active');
  await app.waitFor('id:page-image-1', { timeout: 3000 });
});

test('without Reduce resource usage the page images stay while the window is inactive', async () => {
  const app = await openReader({ reduceResourceUsage: false });
  await app.setLifecycle('inactive');
  await app.wait(1600);
  expect(app.count('id:page-image-1')).toBe(1);
});

function releaseFeed(calls: string[]) {
  return {
    [`GET ${RELEASE_API}`]: () => {
      calls.push(RELEASE_API);
      return {
        headers: { etag: '"v1"' },
        body: {
          tag_name: 'v9.9.9',
          html_url: RELEASE_PAGE,
          draft: false,
          prerelease: false,
        },
      };
    },
    [`POST ${ORIGIN}/*`]: { body: {} },
    [`GET ${ORIGIN}/*`]: { body: {} },
  };
}

async function openApp(calls: string[], preferences: Record<string, unknown> = {}) {
  return open('../App.tsx', {
    modules: ownUserData(),
    storage: { backend: BACKEND, preferences: JSON.stringify(preferences) },
    network: releaseFeed(calls) as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
}

test('About › Updates checks the release feed and opens a newer release', async () => {
  const calls: string[] = [];
  const app = await openApp(calls, { autoCheckUpdates: false });
  await app.keyboard.press('mod+,');
  await app.press('id:settings-category-about');
  await app.waitFor('id:app-update-action');
  expect(app.texts()).toContain('Not checked yet');
  await app.press('id:app-update-action');
  await app.waitFor('text:Update available · 9.9.9', { timeout: 5000 });
  expect(calls.length).toBe(1);
  await app.press('id:app-update-action');
  await app.waitUntil(() => app.openedUrls().includes(RELEASE_PAGE));
  const saved = JSON.parse(app.storage()['app-updates'] ?? '{}') as { etag?: string };
  expect(saved.etag).toBe('"v1"');
});

test('the feed is checked 30 seconds after launch only with automatic checks on', async () => {
  const on: string[] = [];
  const app = await openApp(on);
  await app.wait(31000);
  expect(on.length).toBe(1);
  const off: string[] = [];
  const quiet = await openApp(off, { autoCheckUpdates: false });
  await quiet.wait(31000);
  expect(off.length).toBe(0);
}, 120000);
