import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};
const CHATGPT = {
  available: true,
  signedIn: true,
  accounts: [
    {
      clientId: 'oaiapp_0123456789',
      email: 'reader@example.test',
      subject: 's',
      signedIn: true,
    },
  ],
  activeClientId: 'oaiapp_0123456789',
  pending: false,
  storageAvailable: true,
  error: '',
  authUrl: null,
  lastError: '',
};

/** The sidebar's contents and annotations of a paper that has both, and the ChatGPT Subscription
 * account in the settings, as screenshots in `.shots/annotated-*.png` (`--target macos`). */
test('a paper with a table of contents and annotations shows both in the sidebar', async () => {
  const app = await open('./annotated-app.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({
        reduceResourceUsage: false,
        documentOpenMode: 'manual',
        chatGPTModel: 'gpt-test',
      }),
    },
    network: {
      [`GET ${ORIGIN}/api/chatgpt-subscription/status`]: { body: CHATGPT },
      [`GET ${ORIGIN}/api/chatgpt-subscription/models`]: {
        body: [{ slug: 'gpt-test', display_name: 'GPT Test' }],
      },
      ...NETWORK,
    } as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  const shot = (name: string) =>
    app.screenshot(`.shots/annotated-${name}.png`).catch(() => undefined);
  await app.waitFor('id:page-1', { timeout: 20000 });
  await app.waitFor('id:sidebar-tab-outline');
  await app.wait(1500);
  await app.press('text:Contents');
  await app.waitFor('text:3 Results');
  expect(app.texts()).toContain('2.1 Data');
  await app.wait(1500);
  await shot('contents');
  await app.press('text:Annotations');
  await app.waitUntil(() => app.texts().includes('Which years does this cover?'));
  expect(app.texts()).toContain('Compare with the earlier estimate.');
  await app.wait(1500);
  await shot('annotations');
  await app.keyboard.press('mod+,');
  await app.waitFor('id:settings-category-experimental');
  await app.press('id:settings-category-experimental');
  await app.waitFor('id:chatgpt-subscription-sign-out');
  await app.scroll('id:chatgpt-subscription', 2000);
  await app.wait(700);
  await app
    .window('settings')
    .screenshot('.shots/annotated-chatgpt.png')
    .catch(() => undefined);
  await app.press('id:settings-category-providers');
  await app.press('id:provider-chatgpt-subscription');
  await app.waitFor('id:setting-chatgpt-model');
  expect(app.enabled('id:provider-use')).toBe(true);
  await app.wait(700);
  await app
    .window('settings')
    .screenshot('.shots/annotated-chatgpt-model.png')
    .catch(() => undefined);
});
