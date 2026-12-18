import { expect, open, test } from 'nsh/test';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const DOCUMENT_ID = '00000000-0000-4000-8000-000000000009';

/** The sample document's two lines (`pdftotext -bbox-layout public/sample.pdf`): a justified
 * body and a bold attribution, so the covers sit over real text. */
const PARAGRAPHS = [
  {
    id: 0,
    text: 'The grass-blade is worthy of the great world where it grows.',
    x: 76.4,
    y: 500.9,
    width: 397.3,
    height: 17.7,
    fontSize: 14,
    bold: false,
    textAlign: 'justify',
  },
  {
    id: 1,
    text: 'Rabindranath Tagore, Stray Birds',
    x: 76.4,
    y: 538.6,
    width: 214.8,
    height: 17.7,
    fontSize: 14,
    bold: true,
  },
];

/** A backend that lays every page out as `PARAGRAPHS` and translates a text to `译：…`. */
const NETWORK = {
  [`POST ${ORIGIN}/api/documents`]: { status: 201, body: { id: DOCUMENT_ID } },
  [`POST ${ORIGIN}/api/layout`]: { body: { engine: 'pdf-inspector', paragraphs: PARAGRAPHS } },
  [`POST ${ORIGIN}/api/references-start`]: { body: { page: null } },
  [`POST ${ORIGIN}/api/paragraph-continuation`]: { body: { status: 'classified', combine: false } },
  [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) => {
    const body = JSON.parse(request.body ?? '{}') as { text: string; cacheOnly: boolean };
    if (body.cacheOnly) return { status: 204, body: '' };
    return {
      headers: { 'x-translation-service': 'stub', 'x-translation-outcome': 'success' },
      body: {
        translation: `译文：${body.text}（一段用于检查覆盖、字号与对齐的中文译文）`,
        key: 'k',
        model: 'stub',
        cached: false,
      },
    };
  },
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

async function launch(name: string, preferences: Record<string, unknown>, dark = false) {
  const app = await open('../App.tsx', {
    // The test's window is not the active one in the VM: with Reduce resource usage on, the
    // reader lets the page images go after a second, as Electron does.
    storage: {
      backend: BACKEND,
      preferences: JSON.stringify({ reduceResourceUsage: false, ...preferences }),
    },
    network: NETWORK as never,
    width: 1200,
    height: 850,
    platform: 'macos',
    locale: 'en-US',
    colorScheme: dark ? 'dark' : 'light',
  });
  const shot = (part: string) =>
    app.screenshot(`.shots/visual-${name}-${part}.png`).catch(() => undefined);
  await app.waitFor('id:sample-document', { timeout: 20000 });
  await app.press('id:sample-document');
  await app.waitFor('id:page-1', { timeout: 20000 });
  const translated = () => app.texts().some((text) => text.startsWith('译文：'));
  await app.wait(1500);
  if (!translated()) await app.keyboard.press('mod+r');
  await app.waitUntil(translated, { timeout: 20000 });
  await app.wait(1500);
  return { app, shot };
}

/** The translated-paragraph cover, the comparison-mode hover, the search's current match and
 * the page chrome, light and dark, as `.shots/visual-*.png` (`--target macos`). */
test('translated paragraphs, search and page chrome', async () => {
  {
    const { app, shot } = await launch('reading', {});
    await app.hover('id:translation-1');
    await app.wait(500);
    await shot('translated');
    await app.keyboard.press('mod+f');
    await app.type('id:search-field', 'grass');
    await app.waitUntil(() => app.texts().includes('Found on 1 pages'), { timeout: 15000 });
    expect(app.count('id:search-current')).toBeGreaterThan(0);
    await app.keyboard.press('mod+r');
    await app.wait(1200);
    await shot('search');
  }
  {
    const { app, shot } = await launch('comparison', { interactionMode: 'comparison' });
    await app.hover('id:paragraph-1-1');
    await app.wait(500);
    await shot('hover-translated');
    await app.press('id:paragraph-1-0');
    await app.hover('id:paragraph-1-0');
    await app.wait(500);
    await shot('hover-original');
  }
  {
    const { app, shot } = await launch('dark', {}, true);
    await app.hover('id:translation-1');
    await app.wait(500);
    await shot('translated');
  }
}, 120_000);
