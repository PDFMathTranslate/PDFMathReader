import { expect, open, test } from 'nsh/test';
import { ownUserData } from './tests/user-data';
import { samplePdf } from './tests/sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const TOKEN = 't'.repeat(48);
const BACKEND = JSON.stringify({ origin: ORIGIN, token: TOKEN });
const WIDTH = 1280;
const PAGE_WIDTH_PT = 612;

const PAPER = samplePdf([
  ['1 Introduction', '', 'Reading papers in another language takes time.'],
  ['2 Method', '', 'Each page is rendered natively.'],
]);

const NETWORK = {
  [`POST ${ORIGIN}/api/translate-batch`]: (request: { body?: string | null }) => {
    const body = JSON.parse(request.body ?? '{}') as { items?: { text: string }[] };
    return { body: { results: (body.items ?? []).map((item) => ({ translation: item.text })) } };
  },
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

/** Documents open in tabs, as these tests were written for; Electron's default is windows. */
const TABS = JSON.stringify({ display: { windowMode: 'tabs' } });

async function openPaper(locale = 'en-US', preferences?: string) {
  const app = await open('./App.tsx', {
    modules: ownUserData(),
    storage: { backend: BACKEND, ...(preferences ? { preferences } : {}) },
    network: NETWORK as never,
    width: WIDTH,
    height: 860,
    platform: 'macos',
    locale,
  });
  app.onPick(() => [{ name: 'paper.pdf', type: 'application/pdf', data: PAPER }]);
  await app.press(locale.startsWith('zh') ? 'text:打开 PDF…' : 'text:Open PDF…');
  await app.waitFor('id:page-1');
  return app;
}

function fitWidth(areaWidth: number): number {
  return areaWidth - 2 * 24;
}

test('starts on the empty start page', async () => {
  const app = await open('./App.tsx', {
    modules: ownUserData(),
    storage: { backend: BACKEND },
    network: {},
    platform: 'macos',
  });
  expect(app.texts()).toContain('Open PDF…');
  expect(app.texts()).toContain('Open or drop a PDF and read in your language');
  expect(app.shows('id:sample-document')).toBe(true);
  expect(app.texts()).not.toContain('Recent documents');
  expect(app.shows('id:sidebar-toggle')).toBe(false);
  expect(app.layout('id:toolbar')!.height).toBe(64);
});

test('shows the document in the toolbar, in the system language when it is chosen', async () => {
  const app = await openPaper('zh-CN', JSON.stringify({ interfaceLanguage: 'system' }));
  expect(app.texts()).toContain('paper.pdf');
  expect(app.texts()).toContain('第 1 页，共 2 页');
  expect(app.shows('label:切换缩略图')).toBe(true);
  expect(app.shows('label:搜索文档')).toBe(true);
  expect(app.shows('label:翻译设置')).toBe(true);
});

test('lays the chrome out as the Electron reader does', async () => {
  const app = await openPaper();
  const toolbar = app.layout('id:toolbar')!;
  expect(toolbar.y).toBe(0);
  expect(toolbar.width).toBe(WIDTH);
  expect(app.layout('id:sidebar-toggle')!.x).toBe(88);
  expect(app.layout('id:settings-toggle')!.x + 36).toBe(WIDTH - 14);
  expect(app.layout('id:sidebar')!.width).toBe(210);
  const page = app.layout('id:page-1')!;
  expect(page.y).toBe(64 + 24);
  expect(Math.abs(page.width - fitWidth(WIDTH - 210))).toBeLessThan(1);
  expect(app.viewStyle('id:toolbar')!.backgroundColor).toBeUndefined();
  expect(app.shows('id:titlebar-blur')).toBe(true);
});

test('toggles the sidebar and refits the pages', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+b');
  expect(app.shows('id:sidebar')).toBe(false);
  expect(Math.abs(app.layout('id:page-1')!.width - fitWidth(WIDTH))).toBeLessThan(1);
  await app.press('id:sidebar-toggle');
  expect(app.shows('id:sidebar')).toBe(true);
});

test('jumps to a page from its thumbnail', async () => {
  const app = await openPaper();
  expect(app.accessibility('id:thumbnail-1')!.selected).toBe(true);
  await app.press('id:thumbnail-2');
  await app.waitFor('text:Page 2 of 2');
  expect(app.accessibility('id:thumbnail-2')!.selected).toBe(true);
});

test('zooms with the keyboard and fits the width again', async () => {
  const app = await openPaper();
  const fit = app.layout('id:page-1')!.width - 2;
  const scale = fit / PAGE_WIDTH_PT;
  await app.keyboard.press('mod+plus');
  const zoomed = scale * Math.exp(0.1);
  await app.waitUntil(
    () => Math.abs(app.layout('id:page-1')!.width - 2 - zoomed * PAGE_WIDTH_PT) < 2,
  );
  expect(app.value('id:zoom-field')).toBe(`${Math.round(zoomed * 100)}%`);
  await app.keyboard.press('mod+0');
  await app.waitUntil(() => Math.abs(app.layout('id:page-1')!.width - 2 - fit) < 1);
});

test('switches between translated and original text', async () => {
  const app = await openPaper();
  expect(app.accessibility('id:translation-toggle')!.pressed).toBe('true');
  await app.keyboard.press('mod+r');
  expect(app.accessibility('id:translation-toggle')!.pressed).toBe('false');
  expect(app.accessibility('id:translation-toggle')!.label).toBe('Translation');
});

test('remembers opened documents on the start page', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+w');
  await app.waitFor('text:Recent documents');
  await app.waitFor('id:recent-gallery');
  expect(app.shows('label:Open paper')).toBe(true);
  await app.press('id:recent-view-list');
  await app.waitFor('id:recent-list');
  expect(app.texts()).toContain('2 pages');
  await app.press('label:Remove paper');
  expect(app.texts()).not.toContain('Recent documents');
});

test('a recent cover’s secondary click offers Electron’s document actions', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent-gallery');
  const cover = app.accessibility('label:Open paper');
  expect(cover).not.toBeNull();
  await app.rightClick('label:Open paper');
  const labels = (app.menu() ?? []).map((entry) => entry.label);
  expect(labels).toEqual([
    'Open',
    'Open in New Window',
    'Pin',
    'Remove from Recents',
    'Copy File Location',
    'Reveal in Finder',
    'View Translation Status',
    'Clear Translation Cache',
  ]);
  await app.chooseMenuItem('Pin');
  await app.rightClick('label:Open paper');
  expect((app.menu() ?? []).map((entry) => entry.label)).toContain('Unpin');
  await app.chooseMenuItem('Remove from Recents');
  await app.waitUntil(() => !app.texts().includes('Recent documents'));
});

test('a highlight shows in the sidebar’s annotation browser, which searches and jumps', async () => {
  const app = await openPaper();
  await app.drag('id:text-surface-1', { x: 160, y: 0 });
  await app.waitFor('id:highlight-toolbar');
  await app.press('id:swatch-1');
  await app.waitFor('id:sidebar-tab-annotations');
  await app.press('id:sidebar-tab-annotations');
  await app.waitFor('id:annotation-browser');
  expect(app.count('id:annotation-browser-list')).toBe(1);
  await app.type('id:annotation-browser-search', 'zzzz');
  await app.waitFor('id:annotation-browser-empty');
  await app.clear('id:annotation-browser-search');
  await app.waitFor('id:annotation-browser-list');
});

test('Find while the search bar is open puts the focus back in its field, the query selected', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+f');
  await app.waitFor('id:search-field');
  await app.type('id:search-field', 'Method');
  await app.keyboard.press('tab');
  await app.keyboard.press('mod+f');
  await app.keyboard.press('x');
  expect(app.value('id:search-field')).toBe('x');
});

test('the search bar and the toolbar follow the dark appearance', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+f');
  await app.waitFor('id:search-bar');
  const light = app.viewStyle('id:search-bar')!.backgroundColor;
  const lens = app.viewStyle('id:search-toggle')!.borderColors;
  await app.setColorScheme('dark');
  await app.waitUntil(() => app.viewStyle('id:search-bar')!.backgroundColor !== light);
  expect(app.viewStyle('id:search-toggle')!.borderColors).not.toEqual(lens);
});

test('a tab moves to a window of its own, which takes the reader; closing it hands it back', async () => {
  const app = await openPaper('en-US', TABS);
  await app.keyboard.press('mod+t');
  await app.waitFor('id:tab-2');
  await app.rightClick('id:tab-1');
  await app.press('id:tab-menu-move-to-window');
  await app.waitUntil(() => app.windowIds().length === 2);
  const [, moved] = app.windowIds();
  await app.waitFor('id:parked-window-main');
  expect(app.shows('id:page-1')).toBe(true);
  await app.window(moved).pressClose();
  await app.waitUntil(() => app.windowIds().length === 1);
  await app.waitFor('id:parked-window-main', { state: 'gone' });
  await app.keyboard.press('mod+n');
  await app.waitFor('id:tab-2');
  expect(app.windowIds().length).toBe(1);
});

test('a tab moved to a window of its own opens 28 points down and right of its window', async () => {
  const app = await openPaper('en-US', TABS);
  await app.keyboard.press('mod+t');
  await app.waitFor('id:tab-2');
  const from = app.window('main').state()!;
  await app.rightClick('id:tab-1');
  await app.press('id:tab-menu-move-to-window');
  await app.waitUntil(() => app.windowIds().length === 2);
  const [, moved] = app.windowIds();
  await app.waitUntil(() => app.window(moved).state() !== null);
  const to = app.window(moved).state()!;
  expect(to.bounds.origin.x - from.bounds.origin.x).toBe(28);
  expect(to.bounds.origin.y - from.bounds.origin.y).toBe(28);
  expect(to.contentBounds.size).toEqual(from.contentBounds.size);
});

test('the sidebar’s edge resizes it with the arrow keys, Home and End, as in Electron', async () => {
  const app = await openPaper();
  expect(app.layout('id:sidebar')!.width).toBe(210);
  await app.drag('id:sidebar-resize-handle', { x: 0, y: 0 });
  await app.keyboard.press('arrowright');
  expect(app.layout('id:sidebar')!.width).toBe(230);
  await app.keyboard.press('arrowleft');
  await app.keyboard.press('arrowleft');
  expect(app.layout('id:sidebar')!.width).toBe(200);
  await app.keyboard.press('end');
  await app.keyboard.press('home');
  expect(app.layout('id:sidebar')!.width).toBe(200);
  await app.keyboard.press('end');
  expect(app.layout('id:sidebar')!.width).toBe(WIDTH / 2);
  expect(app.layout('id:sidebar-resize-handle')!.x).toBe(WIDTH / 2 - 6);
});

test('each window’s documents come back in a window of their own at the next launch', async () => {
  const app = await openPaper('en-US', TABS);
  await app.keyboard.press('mod+t');
  await app.waitFor('id:tab-2');
  await app.rightClick('id:tab-2');
  await app.press('id:tab-menu-move-to-window');
  await app.waitUntil(() => app.windowIds().length === 2);
  await app.waitUntil(() => {
    const saved = JSON.parse(app.storage()['document-session'] ?? '{}');
    return saved.windows?.[0]?.documents?.length === 1;
  });
  const storage = app.storage();
  const relaunched = await open('./App.tsx', {
    modules: ownUserData(),
    storage,
    network: NETWORK as never,
    width: WIDTH,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  await relaunched.waitUntil(() => relaunched.windowIds().length === 2, { timeout: 10000 });
  await relaunched.waitFor('id:page-1', { timeout: 10000 });
  expect(relaunched.shows('id:parked-window-main')).toBe(true);
});

test('Rotate Current Page and Align Page Widths and Heights edit the pages; the gallery undoes each', async () => {
  const bindings = { rotatePage: 'mod+alt+r', alignWidths: 'mod+alt+w', alignHeights: 'mod+alt+j' };
  const app = await open('./App.tsx', {
    modules: ownUserData(),
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ general: { shortcutBindings: bindings } }),
    },
    network: NETWORK as never,
    width: WIDTH,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'paper.pdf', type: 'application/pdf', data: PAPER }]);
  await app.press('text:Open PDF…');
  await app.waitFor('id:page-1');
  const frame = (page: number) => app.layout(`id:page-${page}`);
  const landscape = (page: number) => {
    const shown = frame(page);
    return !!shown && shown.width > shown.height;
  };
  const sameWidths = () => {
    const [first, second] = [frame(1), frame(2)];
    return !!first && !!second && Math.abs(first.width - second.width) < 1;
  };
  const sameHeights = () => {
    const [first, second] = [frame(1), frame(2)];
    return !!first && !!second && Math.abs(first.height - second.height) < 1;
  };
  expect(landscape(1) || landscape(2)).toBe(false);
  expect(sameWidths()).toBe(true);

  await app.keyboard.press('mod+alt+r');
  await app.waitUntil(() => landscape(1) && !landscape(2) && !sameWidths(), { timeout: 10000 });

  await app.keyboard.press('mod+alt+w');
  await app.waitUntil(() => landscape(1) && sameWidths(), { timeout: 10000 });
  await app.waitUntil(() => app.texts().includes('Page Changes Saved'));

  const undoInGallery = async () => {
    await app.press('id:thumbnail-1');
    await app.press('id:thumbnail-1');
    await app.waitFor('id:gallery-status', { state: 'gone', timeout: 10000 });
    await app.waitFor('id:gallery-page-1');
    await app.keyboard.press('mod+z');
    await app.waitUntil(() => app.texts().includes('Page Edit Undone'), { timeout: 10000 });
    await app.keyboard.press('escape');
    await app.waitFor('id:page-1');
  };
  await undoInGallery();
  await app.waitUntil(() => landscape(1) && !sameWidths(), { timeout: 10000 });

  await app.keyboard.press('mod+alt+j');
  await app.waitUntil(() => landscape(1) && sameHeights(), { timeout: 10000 });
  await undoInGallery();
  await app.waitUntil(() => landscape(1) && !sameHeights(), { timeout: 10000 });
  await undoInGallery();
  await app.waitUntil(() => !landscape(1) && sameWidths(), { timeout: 10000 });
});
