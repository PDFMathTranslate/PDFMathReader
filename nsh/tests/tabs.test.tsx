import { expect, open, test } from 'nsh/test';
import { ownUserData } from './user-data';
import { samplePdf } from './sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const WIDTH = 1280;

const NETWORK = {
  [`POST ${ORIGIN}/api/translate-batch`]: (request: { body?: string | null }) => {
    const body = JSON.parse(request.body ?? '{}') as { items?: { text: string }[] };
    return { body: { results: (body.items ?? []).map((item) => ({ translation: item.text })) } };
  },
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

function paper(name: string, pages: number) {
  return samplePdf(
    Array.from({ length: pages }, (_, index) => [`${name} page ${index + 1}`, '', 'Body text.']),
  );
}

const FILES = {
  'alpha.pdf': paper('Alpha', 3),
  'beta.pdf': paper('Beta', 5),
};

type Name = keyof typeof FILES;

/** The app with `alpha.pdf` open, and a way to open another file through the picker;
 * `storage` adds entries to the app's storage. */
async function openApp(storage: Record<string, string> = {}) {
  const app = await open('../App.tsx', {
    modules: ownUserData(),
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ display: { windowMode: 'tabs' } }),
      ...storage,
    },
    network: NETWORK as never,
    width: WIDTH,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  let next: Name = 'alpha.pdf';
  app.onPick(() => [{ name: next, type: 'application/pdf', data: FILES[next] }]);
  const pick = async (name: Name) => {
    next = name;
    await app.keyboard.press('mod+o');
    await app.waitFor(`text:${name}`);
  };
  await pick('alpha.pdf');
  await app.waitFor('id:page-1');
  return { app, pick };
}

type App = Awaited<ReturnType<typeof openApp>>['app'];

/** How many tabs the tab bar shows (none while it is hidden). */
function tabCount(app: App) {
  return Array.from({ length: 9 }, (_, index) => app.shows(`id:tab-${index + 1}`)).filter(Boolean)
    .length;
}

test('a lone tab shows no tab bar', async () => {
  const { app } = await openApp();
  expect(app.shows('id:tab-bar')).toBe(false);
  expect(app.layout('id:toolbar')!.height).toBe(64);
});

test('opening a second document opens a tab, and the toolbar grows by the tab bar', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.waitFor('text:Page 1 of 5');
  expect(tabCount(app)).toBe(2);
  expect(app.layout('id:toolbar')!.height).toBe(100);
  const track = app.layout('id:tab-track')!;
  expect(track.y).toBe(65);
  expect(track.height).toBe(28);
  expect(track.x).toBe(12);
  expect(app.layout('id:new-tab')!.x + 28).toBe(WIDTH - 12);
  const first = app.layout('id:tab-1')!;
  const second = app.layout('id:tab-2')!;
  expect(first.height).toBe(24);
  expect(first.width).toBe((track.width - 4) / 2);
  expect(second.x).toBe(first.x + first.width);
  expect(app.viewStyle('id:tab-2')!.backgroundColor).toBeTruthy();
  expect(app.accessibility('id:tab-2')!.selected).toBe(true);
  expect(app.accessibility('id:tab-1')!.selected).toBe(false);
  expect(app.layout('id:sidebar-toggle')!.y).toBe(15);
  expect(app.layout('id:page-1')!.y).toBe(100 + 24);
});

test('opening a document that is already open selects its tab', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.waitFor('text:Page 1 of 5');
  await pick('alpha.pdf');
  await app.waitFor('text:Page 1 of 3');
  expect(tabCount(app)).toBe(2);
  expect(app.accessibility('id:tab-1')!.selected).toBe(true);
});

test('each tab keeps its own page, zoom and view mode', async () => {
  const { app, pick } = await openApp();
  await app.press('id:thumbnail-3');
  await app.waitFor('text:Page 3 of 3');
  await app.keyboard.press('mod+plus');
  const zoomed = app.value('id:zoom-field');
  await pick('beta.pdf');
  await app.waitFor('text:Page 1 of 5');
  await app.waitUntil(() => app.value('id:zoom-field') === zoomed, { timeout: 5000 });
  await app.keyboard.press('mod+minus');
  await app.keyboard.press('mod+minus');
  expect(app.value('id:zoom-field')).not.toBe(zoomed);
  await app.press('id:thumbnail-1');
  await app.press('id:thumbnail-1');
  await app.waitFor('id:gallery-page-1');
  await app.press('id:tab-1');
  await app.waitFor('text:Page 3 of 3');
  expect(app.value('id:zoom-field')).toBe(zoomed);
  expect(app.shows('id:gallery-page-1')).toBe(false);
  await app.keyboard.press('ctrl+tab');
  await app.waitFor('text:Page 1 of 5');
  await app.waitFor('id:gallery-page-1');
});

test('switches tabs with Control-Tab, as Electron does', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.keyboard.press('mod+t');
  expect(tabCount(app)).toBe(3);
  expect(app.accessibility('id:tab-3')!.selected).toBe(true);
  await app.waitFor('text:Open PDF…');
  await app.keyboard.press('ctrl+tab');
  expect(app.accessibility('id:tab-1')!.selected).toBe(true);
  await app.keyboard.press('ctrl+shift+tab');
  expect(app.accessibility('id:tab-3')!.selected).toBe(true);
});

test('Command-1, -2, -3 and -9 set the pages per row and the fit, not the tab', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.waitFor('text:Page 1 of 5');
  await app.keyboard.press('mod+2');
  expect(app.accessibility('id:tab-2')!.selected).toBe(true);
  await app.waitUntil(() => app.layout('id:page-2')?.y === app.layout('id:page-1')!.y);
  await app.keyboard.press('mod+9');
  expect(app.accessibility('id:tab-2')!.selected).toBe(true);
  await app.keyboard.press('mod+1');
  expect(app.accessibility('id:tab-2')!.selected).toBe(true);
  await app.waitUntil(() => app.layout('id:page-2')!.y > app.layout('id:page-1')!.y);
});

test('a new tab opens the start page, and a document opened there stays in it', async () => {
  const { app, pick } = await openApp();
  await app.keyboard.press('mod+t');
  expect(tabCount(app)).toBe(2);
  await app.waitFor('text:Open PDF…');
  expect(app.accessibility('id:tab-2')!.label).toBe('PDFMathReader');
  expect(app.layout('id:library')!.y).toBe(0);
  await pick('beta.pdf');
  await app.waitFor('text:Page 1 of 5');
  expect(tabCount(app)).toBe(2);
  expect(app.accessibility('id:tab-2')!.label).toBe('beta.pdf');
  await app.press('id:new-tab');
  expect(tabCount(app)).toBe(3);
  expect(app.accessibility('id:tab-3')!.selected).toBe(true);
});

test('closes tabs with their button, Command-W and the middle button, and reopens them', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.press('id:tab-1');
  await app.hover('id:tab-1');
  await app.press('id:tab-close-1');
  expect(app.shows('id:tab-bar')).toBe(false);
  await app.waitFor('text:Page 1 of 5');
  await app.keyboard.press('mod+shift+t');
  await app.waitFor('text:Page 1 of 3');
  expect(tabCount(app)).toBe(2);
  expect(app.accessibility('id:tab-1')!.label).toBe('alpha.pdf');
  expect(app.accessibility('id:tab-1')!.selected).toBe(true);
  await app.keyboard.press('mod+w');
  expect(tabCount(app)).toBe(0);
  await app.waitFor('text:Page 1 of 5');
  await app.keyboard.press('mod+w');
  await app.waitFor('text:Open PDF…');
  expect(app.layout('id:toolbar')!.height).toBe(64);
  await app.keyboard.press('mod+shift+t');
  await app.waitFor('text:Page 1 of 5');
  expect(tabCount(app)).toBe(0);
  await pick('alpha.pdf');
  expect(tabCount(app)).toBe(2);
  await app.press('id:tab-1', { button: 'middle' });
  expect(app.shows('id:tab-bar')).toBe(false);
  await app.waitFor('text:Page 1 of 3');
});

test('Command-W on a start page closes its tab, and quits when no tab shows a document', async () => {
  const { app } = await openApp();
  await app.keyboard.press('mod+t');
  await app.waitFor('text:Open PDF…');
  await app.keyboard.press('mod+w');
  expect(tabCount(app)).toBe(0);
  await app.waitFor('text:Page 1 of 3');
  expect(app.quit()).toBe(false);
  await app.keyboard.press('mod+w');
  await app.waitFor('text:Open PDF…');
  await app.keyboard.press('mod+t');
  expect(tabCount(app)).toBe(2);
  await app.keyboard.press('mod+w');
  await app.waitUntil(() => app.quit());
});

test('dragging a tab sideways moves it', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.keyboard.press('mod+t');
  await app.waitFor('text:Open PDF…');
  expect(tabCount(app)).toBe(3);
  const width = app.layout('id:tab-1')!.width;
  await app.drag('id:tab-1', { x: width * 1.6, y: 0 });
  await app.waitUntil(() => app.accessibility('id:tab-1')!.label === 'beta.pdf');
  expect(app.accessibility('id:tab-2')!.label).toBe('alpha.pdf');
  expect(app.accessibility('id:tab-3')!.label).toBe('PDFMathReader');
  expect(app.accessibility('id:tab-3')!.selected).toBe(true);
  await app.drag('id:tab-3', { x: -width * 2.2, y: 0 });
  await app.waitUntil(() => app.accessibility('id:tab-1')!.label === 'PDFMathReader');
  expect(app.accessibility('id:tab-2')!.label).toBe('beta.pdf');
  expect(app.layout('id:tab-1')!.x).toBe(app.layout('id:tab-track')!.x + 2);
});

test('the glass tab menu closes the other tabs, by the keyboard too', async () => {
  const { app, pick } = await openApp();
  await pick('beta.pdf');
  await app.keyboard.press('mod+t');
  await app.rightClick('id:tab-2');
  await app.waitFor('id:glass-menu');
  expect(app.accessibility('id:tab-menu-close')!.label).toBe('Close Tab');
  expect(app.accessibility('id:tab-menu-close-others')!.label).toBe('Close Other Tabs');
  await app.keyboard.press('down');
  expect(app.accessibility('id:tab-menu-close-others')!.selected).toBe(true);
  await app.keyboard.press('enter');
  expect(app.shows('id:tab-bar')).toBe(false);
  await app.waitFor('text:Page 1 of 5');
});

test('returns to the scroll position a tab was left at', async () => {
  const { app, pick } = await openApp({
    preferences: JSON.stringify({ autoHideHeader: false, display: { windowMode: 'tabs' } }),
  });
  await pick('beta.pdf');
  await app.waitFor('text:Page 1 of 5');
  await app.press('id:tab-1');
  await app.scroll('id:pages', 900);
  // The reader keeps the place once it has measured it; the session saver writes that place
  // 400 ms after the last measurement, so the saved view moving off the top means it is kept.
  await app.waitUntil(() => {
    const saved = JSON.parse(app.storage()['document-session'] ?? '{}');
    const view = saved.documents?.find((entry: { id: string }) => entry.id === alphaId(app))?.view;
    return !!view && (view.page > 0 || view.offsetY > 0.05);
  });
  const top = app.layout('id:page-2')!.y;
  const indicator = app.texts().find((text) => text.endsWith(' of 3'));
  await app.press('id:tab-2');
  await app.waitFor('text:Page 1 of 5');
  await app.press('id:tab-1');
  await app.waitUntil(() => {
    const page = app.layout('id:page-2');
    return !!page && Math.abs(page.y - top) < 2;
  });
  expect(app.texts()).toContain(indicator);
});

/** The library id of `alpha.pdf`, the document the app opened first. */
function alphaId(app: { storage(): Record<string, string> }): string | undefined {
  const entries = JSON.parse(app.storage().library ?? '[]') as { id: string; title: string }[];
  return entries.find((entry) => entry.title === 'alpha')?.id;
}
