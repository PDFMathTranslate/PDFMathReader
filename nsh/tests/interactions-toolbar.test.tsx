import { expect, open, test } from 'nsh/test';
import { toolbarHint } from '../src/shell/Toolbar';
import { LINK_TOPS, linkedPdf } from './navigation-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

const start = () =>
  open('../App.tsx', {
    storage: { backend: BACKEND },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });

test('the settings gear shows on the start page, as Electron’s toolbar keeps it', async () => {
  const app = await start();
  await app.waitFor('id:settings-toggle', { timeout: 20000 });
  expect(app.layout('id:search-toggle')).toBeFalsy();
  expect(app.layout('id:translation-toggle')).toBeFalsy();
  expect(app.accessibility('id:settings-toggle')!.label).toBe('Translation settings');
});

test('toolbar buttons carry Electron’s accessibility labels', async () => {
  const app = await start();
  app.onPick(() => [{ name: 'linked.pdf', type: 'application/pdf', data: linkedPdf() }]);
  await app.keyboard.press('mod+o');
  await app.waitFor(`id:link-1-${LINK_TOPS.named}-72`, { timeout: 20000 });
  expect(app.accessibility('id:sidebar-toggle')!.label).toBe('Toggle thumbnails');
  expect(app.accessibility('id:translation-toggle')!.label).toBe('Translation');
  expect(app.accessibility('id:search-toggle')!.label).toBe('Search document');
  expect(app.accessibility('id:previous-page')!.disabled).toBe(true);
  expect(app.accessibility('id:next-page')!.disabled).not.toBe(true);
});

test('toolbar tooltips end with the command’s current shortcut, as Electron’s toolbarHint', () => {
  expect(toolbarHint('Search original or translated text', 'find')).toMatch(
    /^Search original or translated text \((⌘F|Ctrl\+F)\)$/,
  );
  expect(toolbarHint('Open translation settings', 'settings')).toMatch(
    /^Open translation settings \((⌘,|Ctrl\+,)\)$/,
  );
  expect(toolbarHint('Rotate', 'rotatePage')).toBe('Rotate');
});
