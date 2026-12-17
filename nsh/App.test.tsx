import { expect, open, test } from 'nsh/test';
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

async function openPaper(locale = 'en-US') {
  const app = await open('./App.tsx', {
    storage: { backend: BACKEND },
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
    storage: { backend: BACKEND },
    network: {},
    platform: 'macos',
  });
  expect(app.texts()).toContain('Open PDF…');
  expect(app.texts()).toContain('Open or drop a PDF to read it in your language');
  expect(app.texts()).not.toContain('Recent documents');
  expect(app.shows('id:sidebar-toggle')).toBe(false);
  expect(app.layout('id:toolbar')!.height).toBe(64);
});

test('shows the document in the toolbar, in the system language', async () => {
  const app = await openPaper('zh-CN');
  expect(app.texts()).toContain('paper.pdf');
  expect(app.texts()).toContain('第 1 页，共 2 页');
  expect(app.shows('label:隐藏页面缩略图')).toBe(true);
  expect(app.shows('label:搜索文档')).toBe(true);
  expect(app.shows('label:翻译设置')).toBe(true);
});

test('lays the chrome out as the Electron reader does', async () => {
  const app = await openPaper();
  const toolbar = app.layout('id:toolbar')!;
  expect(toolbar.y).toBe(0);
  expect(toolbar.width).toBe(WIDTH);
  expect(app.layout('id:sidebar-toggle')!.x).toBe(88);
  expect(app.layout('id:settings-toggle')!.x + 38).toBe(WIDTH - 14);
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
  expect(app.shows('label:Show translated text')).toBe(true);
});

test('remembers opened documents on the start page', async () => {
  const app = await openPaper();
  await app.keyboard.press('mod+shift+l');
  await app.waitFor('text:Recent documents');
  expect(app.texts()).toContain('paper.pdf');
  expect(app.texts()).toContain('2 pages');
  await app.press('label:Remove paper');
  expect(app.texts()).not.toContain('Recent documents');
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
