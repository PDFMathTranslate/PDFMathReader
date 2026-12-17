import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

/** The main window, the page's context menu and the settings window in Japanese, Arabic (right to
 * left) and German, for `.shots/i18n-*.png`. */
for (const language of ['ja', 'ar', 'de'])
  test(`the interface in ${language}`, async () => {
    const app = await open('../App.tsx', {
      storage: {
        backend: BACKEND,
        preferences: JSON.stringify({ interfaceLanguage: language, reduceResourceUsage: false }),
      },
      network: NETWORK as never,
      width: 1180,
      height: 820,
      platform: 'macos',
      locale: 'en-US',
    });
    await app.waitFor('id:settings-toggle', { timeout: 20000 });
    await app.screenshot(`.shots/i18n-${language}-start.png`);
    await app.press('id:sample-document');
    await app.waitFor('id:page-1', { timeout: 20000 });
    await app.wait(3000);
    await app.screenshot(`.shots/i18n-${language}-main.png`);
    await app.press('id:thumbnail-1');
    await app.press('id:thumbnail-1');
    await app.waitFor('id:gallery-page-1');
    await app.wait(800);
    await app.rightClick('id:gallery-page-1');
    const glass = await app
      .waitFor('id:glass-menu', { timeout: 5000 })
      .then(() => true)
      .catch(() => false);
    if (glass) {
      await app.wait(400);
      await app.screenshot(`.shots/i18n-${language}-menu.png`);
    } else console.log(`${language} native menu: ${JSON.stringify(app.menu())}`);
    await app.keyboard.press('escape');
    await app.keyboard.press('mod+,');
    await app.waitFor('id:settings-panel');
    await app.press('id:settings-category-appearance');
    await app.wait(600);
    await app.window('settings').screenshot(`.shots/i18n-${language}-settings.png`);
    expect(app.shows('id:settings-panel')).toBe(true);
  });
