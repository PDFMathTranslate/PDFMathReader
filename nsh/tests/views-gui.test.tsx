import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/api/translate-batch`]: (request: { body?: string | null }) => {
    const body = JSON.parse(request.body ?? '{}') as { items?: { text: string }[] };
    return { body: { results: (body.items ?? []).map((item) => ({ translation: item.text })) } };
  },
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

/** The launch view, the sample document freshly opened and the start page with it among the
 * recents, as screenshots in `.shots/views-*.png` (`--target macos`). Reduce resource usage is
 * off: the test runner launches the app without activating it, so with it on the reader counts
 * as in the background and lets its page images go. */
test('the launch view, a freshly opened document and the recents', async () => {
  const app = await open('../App.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ reduceResourceUsage: false }),
    },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  const shot = (name: string) => app.screenshot(`.shots/views-${name}.png`).catch(() => undefined);
  await app.waitFor('id:sample-document');
  await app.wait(600);
  await shot('launch');
  await app.press('id:sample-document');
  await app.waitFor('id:page-1', { timeout: 20000 });
  await app.waitUntil(() => app.texts().some((text) => /^Page 1 of \d+$/.test(text)));
  expect(app.shows('id:sidebar')).toBe(true);
  expect(app.shows('id:search-bar')).toBe(false);
  await app.wait(5000);
  await shot('opened');
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent');
  await app.wait(1500);
  await shot('recents');
});
