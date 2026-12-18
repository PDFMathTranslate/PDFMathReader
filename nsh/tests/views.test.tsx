import { describe, expect, open, test } from 'nsh/test';
import { DEFAULT_DISPLAY, parseDisplay } from '../src/aids/display-options';
import { parseDocumentViews } from '../src/navigation/restore';
import { opensTranslated } from '../src/settings/apply';
import { DEFAULT_PREFERENCES, parsePreferences } from '../src/settings/preferences';
import { samplePdf } from './sample-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const NETWORK = {
  [`POST ${ORIGIN}/api/translate-batch`]: (request: { body?: string | null }) => {
    const body = JSON.parse(request.body ?? '{}') as { items?: { text: string }[] };
    return { body: { results: (body.items ?? []).map((item) => ({ translation: item.text })) } };
  },
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

const ALPHA = samplePdf(
  Array.from({ length: 3 }, (_, index) => [`Alpha page ${index + 1}`, '', 'Body text.']),
);

async function launch(storage: Record<string, string> = {}) {
  const app = await open('../App.tsx', {
    storage: { backend: BACKEND, ...storage },
    network: NETWORK as never,
    width: 1280,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
  });
  app.onPick(() => [{ name: 'alpha.pdf', type: 'application/pdf', data: ALPHA }]);
  return app;
}

describe("Electron's preference defaults", () => {
  test('documents open in windows, EPUB is supported and the interface starts in English', () => {
    expect(DEFAULT_DISPLAY.windowMode).toBe('window');
    expect(parseDisplay({}).windowMode).toBe('window');
    expect(parseDisplay({ windowMode: 'tabs' }).windowMode).toBe('tabs');
    const parsed = parsePreferences({});
    expect(parsed.epubEnabled).toBe(true);
    expect(parsed.interfaceLanguage).toBe('en');
    expect(parsed.documentOpenMode).toBe('translation');
    expect(parsed.interactionMode).toBe('reading');
    expect(parsed.translationMode).toBe('reading-ahead');
    expect(parsed.restoreDocuments).toBe(true);
    expect(parsed.autoHideHeader).toBe(true);
    expect(DEFAULT_PREFERENCES.targetLanguage).toBe('Simplified Chinese');
    expect(DEFAULT_PREFERENCES.sourceLanguage).toBe('English');
  });
});

describe('whether an opened document shows its translation', () => {
  test('as it was last read, else as New document opens in says; Manual opens the original', () => {
    expect(opensTranslated('translation', null)).toBe(true);
    expect(opensTranslated('original', null)).toBe(false);
    expect(opensTranslated('manual', null)).toBe(false);
    expect(opensTranslated('translation', false)).toBe(false);
    expect(opensTranslated('original', true)).toBe(true);
    expect(opensTranslated('manual', true)).toBe(false);
  });
});

describe('saved document views', () => {
  test('readable views are kept, broken ones dropped', () => {
    const views = parseDocumentViews(
      JSON.stringify({
        good: {
          view: { page: 4, offsetX: 0, offsetY: 0.25 },
          zoom: 1.5,
          fit: 'height',
          pagesPerRow: 2,
          crop: { x: 0, y: 0 },
          direction: 'vertical',
          showTranslations: false,
        },
        bad: { view: { page: -1 } },
      }),
    );
    expect([...views.keys()]).toEqual(['good']);
    expect(views.get('good')!.view.page).toBe(4);
    expect(views.get('good')!.fit).toBe('height');
    expect(views.get('good')!.showTranslations).toBe(false);
    expect(parseDocumentViews('not json').size).toBe(0);
  });
});

test('the launch view is the start page with Open PDF… and the sample document', async () => {
  const app = await launch();
  await app.waitFor('id:library');
  expect(app.shows('text:Open PDF…')).toBe(true);
  expect(app.shows('text:Open or drop a PDF and read in your language')).toBe(true);
  expect(app.shows('id:sample-document')).toBe(true);
  expect(app.shows('id:recent')).toBe(false);
  expect(app.shows('id:sidebar')).toBe(false);
  expect(app.shows('id:tab-bar')).toBe(false);
});

test('a newly opened document shows page 1 translated, with the sidebar and no search bar', async () => {
  const app = await launch();
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  await app.waitFor('text:Page 1 of 3');
  expect(app.shows('id:sidebar')).toBe(true);
  expect(app.shows('id:sidebar-switch')).toBe(false);
  expect(app.shows('id:search-bar')).toBe(false);
  expect(app.shows('id:tab-bar')).toBe(false);
  expect(app.shows('id:sample-document')).toBe(false);
});

test('the start page lists the recent document and Clear empties the list', async () => {
  const app = await launch();
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent');
  expect(app.shows('id:sample-document')).toBe(false);
  await app.press('id:clear-recents');
  await app.waitFor('id:sample-document');
  expect(app.shows('id:recent')).toBe(false);
});

test('reopening a recent document returns to where it was read', async () => {
  const app = await launch();
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  await app.keyboard.press('end');
  await app.waitFor('text:Page 3 of 3');
  await app.wait(800);
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent');
  await app.waitUntil(() => (app.storage()['document-views'] ?? '').includes('"page":2'));
  await app.press('label:Open alpha');
  await app.waitFor('text:Page 3 of 3');
});

test('a document opens with the layout saved at the last launch', async () => {
  const app = await launch({
    'last-layout': JSON.stringify({
      pagesPerRow: 2,
      fit: 'width',
      direction: 'vertical',
      zoom: null,
    }),
  });
  await app.waitFor('id:library');
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-2');
  expect(app.layout('id:page-2')!.y).toBe(app.layout('id:page-1')!.y);
});

test('a document opened while the app is inactive shows its pages once the app is active', async () => {
  const app = await launch();
  await app.waitFor('id:library');
  await app.setLifecycle('inactive');
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  await app.wait(1500);
  expect(app.shows('id:page-image-1')).toBe(false);
  await app.setLifecycle('active');
  await app.waitFor('id:page-image-1', { timeout: 5000 });
});

test('a recent document reopens with its sidebar as it was left; a new one shows it', async () => {
  const app = await launch();
  await app.keyboard.press('mod+o');
  await app.waitFor('id:page-1');
  expect(app.shows('id:sidebar')).toBe(true);
  await app.keyboard.press('mod+b');
  await app.waitFor('id:sidebar', { state: 'gone' });
  await app.wait(800);
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent');
  await app.press('label:Open alpha');
  await app.waitFor('id:page-1');
  expect(app.shows('id:sidebar')).toBe(false);
});

test('a double click on a thumbnail opens the page gallery; a single one goes to the page', async () => {
  const app = await launch();
  await app.keyboard.press('mod+o');
  await app.waitFor('id:thumbnail-2');
  await app.press('id:thumbnail-2');
  await app.waitFor('text:Page 2 of 3');
  expect(app.shows('id:gallery')).toBe(false);
  await app.press('id:thumbnail-2');
  await app.waitFor('id:gallery');
});

test('outside the foreground thumbnails and recent covers wait, and released thumbnails come back', async () => {
  const app = await launch();
  await app.waitFor('id:library');
  await app.setLifecycle('inactive');
  await app.keyboard.press('mod+o');
  await app.waitFor('id:thumbnail-1');
  await app.wait(1500);
  expect(app.shows('id:thumbnail-image-1')).toBe(false);
  await app.setLifecycle('active');
  await app.waitFor('id:thumbnail-image-1', { timeout: 5000 });
  await app.setLifecycle('inactive');
  await app.waitFor('id:thumbnail-image-1', { state: 'gone', timeout: 5000 });
  await app.setLifecycle('active');
  await app.waitFor('id:thumbnail-image-1', { timeout: 5000 });
  await app.setLifecycle('inactive');
  await app.keyboard.press('mod+w');
  await app.waitFor('id:recent');
  await app.wait(1500);
  expect(app.shows('id:recent-cover-image')).toBe(false);
  await app.setLifecycle('active');
  await app.waitFor('id:recent-cover-image', { timeout: 5000 });
});
