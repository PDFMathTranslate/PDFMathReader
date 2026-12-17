import { expect, open, test } from 'nsh/test';

/** The settings sections other workers wrote, mounted where Electron shows them, and the
 * toolbar's kernel pop-up. Under `--target macos` it saves a screenshot of each. */
const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const PDF = new URL('../.shots/ref/abadie.pdf', import.meta.url.replace(/^asset:/, 'file://')).href;
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

test('new settings sections sit on their Electron pages; the kernel shortcut shows in the toolbar', async () => {
  const app = await open('../App.tsx', {
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ showKernelToolbarShortcut: true, engine: 'pdf_math_fast' }),
    },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  const shot = (name: string) =>
    app.screenshot(`.shots/settings-${name}.png`).catch(() => undefined);
  await app.waitFor('text:Open PDF…', { timeout: 10000 });
  await app.dropFiles('id:app', [PDF]);
  await app.waitFor('id:page-1', { timeout: 30000 });
  await app.waitFor('id:toolbar-kernel');
  await shot('toolbar-kernel');

  const reveal = async (selector: string) => {
    await app.waitFor(selector);
    for (let step = 0; step < 40; step += 1) {
      const content = app.layout('id:settings-content')!;
      const target = app.layout(selector)!;
      if (target.y + target.height <= content.y + content.height - 8 && target.y >= content.y)
        return;
      await app.scroll('id:settings-content', target.y < content.y ? -200 : 200);
    }
    throw new Error(`${selector} never scrolled into view`);
  };
  const page = async (category: string, selectors: string[], name: string) => {
    await app.press(`id:settings-category-${category}`);
    for (const selector of selectors) {
      await reveal(selector);
      await shot(`${name}-${selectors.indexOf(selector) + 1}`);
    }
  };

  await app.press('id:settings-toggle');
  await app.waitFor('id:settings-panel');
  await page(
    'appearance',
    ['id:setting-app-icon', 'id:setting-kernel-toolbar-shortcut'],
    'appearance',
  );
  await page(
    'general',
    ['id:setting-window-mode', 'id:setting-auto-align-document-width'],
    'general',
  );
  await page('experimental', ['id:setting-topic-sentence-detection'], 'experimental');
  await page('kernel', ['text:Mode settings'], 'advanced');
  expect(app.texts()).toContain('Mode settings');

  await app.type('id:settings-search', 'topic sentences with');
  await app.waitUntil(() => app.texts().includes('Check topic sentences with Jev'));
}, 120_000);
