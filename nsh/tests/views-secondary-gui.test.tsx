import { open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

/** The secondary views as screenshots in `.shots/secondary-*.png` (`--target macos`): the page
 * gallery and the settings pages Electron arranges differently. Reduce
 * resource usage is off, as the runner leaves the app inactive. */
test('the gallery and the settings pages', async () => {
  const app = await open('../App.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ reduceResourceUsage: false, documentOpenMode: 'original' }),
    },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  const shot = (name: string) =>
    app.screenshot(`.shots/secondary-${name}.png`).catch(() => undefined);
  await app.waitFor('id:sample-document');
  await app.press('id:sample-document');
  await app.waitFor('id:thumbnail-1', { timeout: 20000 });
  await app.wait(3000);
  await app.press('id:thumbnail-1');
  await app.press('id:thumbnail-1');
  await app.waitFor('id:gallery');
  await app.wait(3000);
  await shot('gallery');
  await app.keyboard.press('mod+,');
  const settings = app.window('settings');
  await app.waitFor('id:settings-category-general');
  for (const section of ['general', 'appearance', 'performance', 'kernel', 'experimental']) {
    await app.press(`id:settings-category-${section}`);
    await app.wait(700);
    await settings.screenshot(`.shots/secondary-settings-${section}.png`).catch(() => undefined);
  }
});
