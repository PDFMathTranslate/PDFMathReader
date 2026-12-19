import { expect, open, test } from 'nsh/test';
import { LINK_TOPS, linkedPdf } from './navigation-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

async function openPaper() {
  const app = await open('../App.tsx', {
    storage: { backend: BACKEND },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'linked.pdf', type: 'application/pdf', data: linkedPdf() }]);
  await app.keyboard.press('mod+o');
  await app.waitFor(`id:link-1-${LINK_TOPS.named}-72`, { timeout: 20000 });
  await app.wait(600);
  return app;
}

test('Space, Shift+Space and the arrows scroll the pages as Chromium does in Electron', async () => {
  const app = await openPaper();
  const top = () => app.layout('id:page-1')!.y;
  const start = top();
  await app.keyboard.press('down');
  await app.wait(300);
  expect(Math.round(start - top())).toBe(40);
  await app.keyboard.press('up');
  await app.wait(300);
  expect(Math.round(top())).toBe(Math.round(start));
  await app.keyboard.press('space');
  await app.wait(300);
  const paged = start - top();
  expect(paged).toBeGreaterThan(400);
  await app.keyboard.press('shift+space');
  await app.wait(300);
  expect(Math.round(top())).toBe(Math.round(start));
});

test('↑ and ↓ on a focused thumbnail go to the page beside it, as Electron’s sidebarKeyboard', async () => {
  const app = await openPaper();
  if (!app.layout('id:thumbnail-1')) await app.press('id:sidebar-toggle');
  await app.waitFor('id:thumbnail-1', { timeout: 5000 });
  await app.press('id:thumbnail-1');
  await app.keyboard.press('down');
  await app.wait(400);
  expect(app.accessibility('id:thumbnail-2')!.selected).toBe(true);
  await app.keyboard.press('down');
  await app.wait(400);
  expect(app.accessibility('id:thumbnail-3')!.selected).toBe(true);
  await app.keyboard.press('up');
  await app.wait(400);
  expect(app.accessibility('id:thumbnail-2')!.selected).toBe(true);
});

test('← → Home End move through the search modes, as Electron’s moveMode', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+f');
  await app.waitFor('id:search-mode-fuzzy');
  await app.press('id:search-mode-fuzzy');
  const checked = (mode: string) => app.accessibility(`id:search-mode-${mode}`)!.checked === 'true';
  await app.keyboard.press('right');
  expect(checked('exact')).toBe(true);
  await app.keyboard.press('end');
  expect(checked('regex')).toBe(true);
  await app.keyboard.press('right');
  expect(checked('fuzzy')).toBe(true);
  await app.keyboard.press('left');
  expect(checked('regex')).toBe(true);
  await app.keyboard.press('home');
  expect(checked('fuzzy')).toBe(true);
});

test('↑ ↓ Home End move through the settings categories, as Electron’s navKey', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+,');
  await app.waitFor('id:settings-category-general');
  await app.press('id:settings-category-general');
  const selected = (id: string) => app.accessibility(`id:settings-category-${id}`)!.selected;
  await app.keyboard.press('down');
  expect(selected('appearance')).toBe(true);
  await app.keyboard.press('end');
  expect(selected('about')).toBe(true);
  await app.keyboard.press('down');
  expect(selected('general')).toBe(true);
  await app.keyboard.press('up');
  expect(selected('about')).toBe(true);
});

test('a page opened from the sidebar offers the way back, which ⌘⌫ takes', async () => {
  const app = await openPaper();
  if (!app.layout('id:thumbnail-1')) await app.press('id:sidebar-toggle');
  await app.waitFor('id:thumbnail-3', { timeout: 5000 });
  await app.press('id:thumbnail-3');
  await app.wait(400);
  expect(app.accessibility('id:thumbnail-3')!.selected).toBe(true);
  expect(app.texts()).toContain('Return to page 1');
  await app.keyboard.press('mod+backspace');
  await app.wait(400);
  expect(app.accessibility('id:thumbnail-1')!.selected).toBe(true);
});

test('⌘K opens General with the current mode focused, and the arrows choose, as Electron’s Choose Kernel…', async () => {
  const app = await openPaper();
  const checked = (mode: string) => app.accessibility(`id:setting-engine-${mode}`)!.checked;
  const chosen = async () => {
    await app.keyboard.press('mod+k');
    await app.waitFor('id:setting-engine');
    await app.wait(300);
  };
  await chosen();
  expect(checked('pdf_inspector')).toBe('true');
  await app.keyboard.press('right');
  expect(checked('pdf_math_fast')).toBe('true');
  await app.keyboard.press('end');
  expect(checked('pdf_math_precise')).toBe('true');
  await app.press('id:settings-category-about');
  expect(app.shows('id:setting-engine')).toBe(false);
  await chosen();
  await app.keyboard.press('down');
  expect(checked('pdf_inspector')).toBe('true');
});
