import { expect, open, test } from 'nsh/test';
import { LINK_TOPS, LINK_URL, linkedPdf, TARGETS } from './navigation-pdf';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const WIDTH = 1280;
const HEIGHT = 860;
const TOOLBAR = 64;
const GUTTER = 24;
const PAPER = linkedPdf();

const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

async function launch(storage: Record<string, string> = { backend: BACKEND }) {
  return open('../App.tsx', {
    storage,
    network: NETWORK as never,
    width: WIDTH,
    height: HEIGHT,
    platform: 'macos',
    locale: 'en-US',
  });
}

async function openPaper() {
  const app = await launch();
  app.onPick(() => [{ name: 'linked.pdf', type: 'application/pdf', data: PAPER }]);
  await app.keyboard.press('mod+o');
  await app.waitFor(`id:link-1-${LINK_TOPS.named}-72`, { timeout: 20000 });
  return app;
}

type App = Awaited<ReturnType<typeof openPaper>>;

/** Where point `top` (page points from its top) of page `index` is, in window points. */
function pointY(app: App, index: number, top: number): number | null {
  const box = app.layout(`id:page-${index + 1}`);
  if (!box) return null;
  const scale = (box.width - 2) / 612;
  return box.y + 1 + top * scale;
}

function atTop(app: App, index: number, top: number): boolean {
  const y = pointY(app, index, top);
  return y !== null && Math.abs(y - TOOLBAR) < 3;
}

test('a named citation link puts its destination at the top and offers the way back', async () => {
  const app = await openPaper();
  const before = app.layout('id:page-1')!.y;
  await app.press(`id:link-1-${LINK_TOPS.named}-72`);
  await app.waitUntil(() => atTop(app, TARGETS.named.page, TARGETS.named.top), { timeout: 5000 });
  await app.waitFor('text:Return to page 1');
  expect(app.layout('id:reference-return')!.x).toBeLessThanOrEqual(210 + 22);

  await app.press('id:reference-return');
  await app.waitUntil(() => Math.abs((app.layout('id:page-1')?.y ?? -1e9) - before) < 2, {
    timeout: 5000,
  });
});

test('a GoTo link with an XYZ array goes there, and ⌘⌫ comes back', async () => {
  const app = await openPaper();
  const before = app.layout('id:page-1')!.y;
  await app.press(`id:link-1-${LINK_TOPS.direct}-72`);
  await app.waitUntil(() => atTop(app, TARGETS.direct.page, TARGETS.direct.top), {
    timeout: 5000,
  });
  await app.keyboard.press('mod+backspace');
  await app.waitUntil(() => Math.abs((app.layout('id:page-1')?.y ?? -1e9) - before) < 2, {
    timeout: 5000,
  });
});

test('a URI link opens in the browser and leaves the reader where it is', async () => {
  const app = await openPaper();
  const before = app.layout('id:page-1')!.y;
  await app.press(`id:link-1-${LINK_TOPS.url}-72`);
  await app.waitUntil(() => app.openedUrls().includes(LINK_URL));
  expect(app.layout('id:page-1')!.y).toBe(before);
});

/** Whether page `index`'s frame starts a gutter below the toolbar, as a page step leaves it. */
function pageAtTop(app: App, index: number): boolean {
  const box = app.layout(`id:page-${index + 1}`);
  return !!box && Math.abs(box.y - (TOOLBAR + GUTTER)) < 2;
}

test('End, Home, Page Down and Shift-Up move by page as Electron binds them', async () => {
  const app = await openPaper();
  await app.keyboard.press('end');
  await app.waitUntil(() => pageAtTop(app, 5), { timeout: 5000 });
  await app.keyboard.press('home');
  await app.waitUntil(() => pageAtTop(app, 0), { timeout: 5000 });
  await app.keyboard.press('pagedown');
  await app.waitUntil(() => pageAtTop(app, 1), { timeout: 5000 });
  await app.keyboard.press('shift+up');
  await app.waitUntil(() => pageAtTop(app, 0), { timeout: 5000 });
});

test('the documents and the place in them come back at the next launch', async () => {
  const app = await openPaper();
  await app.press(`id:link-1-${LINK_TOPS.direct}-72`);
  await app.waitUntil(() => atTop(app, TARGETS.direct.page, TARGETS.direct.top), {
    timeout: 5000,
  });
  await app.waitUntil(
    () => {
      const saved = JSON.parse(app.storage()['document-session'] ?? '{"documents":[]}') as {
        documents: { view: { page: number; offsetY: number } }[];
      };
      return saved.documents[0]?.view.page === TARGETS.direct.page;
    },
    { timeout: 5000 },
  );
  const storage = app.storage();
  const session = JSON.parse(storage['document-session']) as {
    documents: { view: { offsetY: number } }[];
  };
  expect(Math.abs(session.documents[0].view.offsetY * 792 - TARGETS.direct.top)).toBeLessThan(3);

  const again = await launch(storage);
  await again.waitFor(`id:page-${TARGETS.direct.page + 1}`, { timeout: 20000 });
  await again.waitUntil(() => atTop(again, TARGETS.direct.page, TARGETS.direct.top), {
    timeout: 5000,
  });
});

test('with Restore documents on startup off the next launch shows the start page', async () => {
  const app = await openPaper();
  await app.waitUntil(() => !!app.storage()['document-session']?.includes('"documents":[{'), {
    timeout: 5000,
  });
  const storage = app.storage();
  const preferences = JSON.parse(storage.preferences ?? '{}') as Record<string, unknown>;
  storage.preferences = JSON.stringify({ ...preferences, restoreDocuments: false });
  const again = await launch(storage);
  await again.waitFor('id:library-scene', { timeout: 20000 });
  expect(again.layout('id:page-1')).toBeFalsy();
});
