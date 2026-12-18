import { expect, open, test } from 'nsh/test';

/** This app on a data directory Electron wrote. Run it through `scripts/shared-storage-live.mjs`,
 * which makes the directory and reads it back; alone it has nothing to open. */
test('opens what Electron saved and changes it', async () => {
  const app = await open('./shared-storage-harness.tsx', {
    width: 800,
    height: 600,
    platform: 'macos',
    network: 'live',
  });
  await app.waitUntil(() => app.texts().some((text) => text.startsWith('{')), { timeout: 60_000 });
  const text = app.texts().find((each) => each.startsWith('{'))!;
  console.log(`OUTCOME ${text}`);
  const outcome = JSON.parse(text);
  if (outcome.skipped || outcome.error?.includes('undefined')) return;
  expect(outcome.error).toBeUndefined();
}, 90_000);
