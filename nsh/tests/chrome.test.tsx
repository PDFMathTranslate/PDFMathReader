import { expect, open, test } from 'nsh/test';
import { ownUserData } from './user-data';

const ORIGIN = 'http://127.0.0.1:5199';
const BACKEND = JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) });
const WIDTH = 1280;

const NETWORK = {
  [`POST ${ORIGIN}/*`]: { body: {} },
  [`GET ${ORIGIN}/*`]: { body: {} },
};

const CHAPTERS = ['Alpha Chapter', 'Beta Chapter', 'Gamma Chapter'];

/** Three Letter pages, each a chapter of the outline; `nested` puts the last two under the first. */
function outlinedPdf(nested = false): Uint8Array {
  const pages = CHAPTERS.length;
  const pageId = (index: number) => 4 + index * 2;
  const outlineId = 4 + pages * 2;
  const itemId = (index: number) => outlineId + 1 + index;
  const objects: string[] = [];
  objects[1] = `<< /Type /Catalog /Pages 2 0 R /Outlines ${outlineId} 0 R >>`;
  objects[2] = `<< /Type /Pages /Kids [${CHAPTERS.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] /Count ${pages} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  CHAPTERS.forEach((title, index) => {
    const stream = `BT\n/F1 12 Tf\n72 740 Td\n(${title}) Tj\nET`;
    objects[pageId(index)] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId(index) + 1} 0 R >>`;
    objects[pageId(index) + 1] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    const links = [
      index > (nested ? 1 : 0) ? `/Prev ${itemId(index - 1)} 0 R` : '',
      index < pages - 1 && !(nested && index === 0) ? `/Next ${itemId(index + 1)} 0 R` : '',
      nested && index === 0
        ? `/First ${itemId(1)} 0 R /Last ${itemId(pages - 1)} 0 R /Count 2`
        : '',
    ].join(' ');
    objects[itemId(index)] =
      `<< /Title (${title}) /Parent ${nested && index > 0 ? itemId(0) : outlineId} 0 R ${links} ` +
      `/Dest [${pageId(index)} 0 R /XYZ 0 792 0] >>`;
  });
  objects[outlineId] =
    `<< /Type /Outlines /First ${itemId(0)} 0 R /Last ${itemId(nested ? 0 : pages - 1)} 0 R /Count ${pages} >>`;
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id++) {
    offsets.push(pdf.length);
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

async function openOutlined(
  options: { reducedMotion?: boolean; clock?: object; storage?: Record<string, string> } = {},
  nested = false,
) {
  const app = await open('../App.tsx', {
    modules: ownUserData(),
    network: NETWORK as never,
    width: WIDTH,
    height: 860,
    platform: 'macos',
    locale: 'en-US',
    ...options,
    storage: { backend: BACKEND, ...options.storage },
  });
  app.onPick(() => [{ name: 'chapters.pdf', type: 'application/pdf', data: outlinedPdf(nested) }]);
  await app.press('text:Open PDF…');
  await app.waitFor('id:page-1');
  return app;
}

test('the chrome is glass: a clear titlebar, glass capsules and a transparent sidebar', async () => {
  const app = await openOutlined();
  expect(app.viewStyle('id:toolbar')!.backgroundColor).toBeUndefined();
  expect(app.shows('id:titlebar-blur')).toBe(true);
  expect(app.layout('id:titlebar-blur')!.height).toBe(64 + 28);
  expect(app.viewStyle('id:sidebar')!.backgroundColor).toBeUndefined();
  expect(app.layout('id:titlebar-wash-page')!.height).toBe(64 + 28);
  expect(app.layout('id:titlebar-wash-sidebar')!.width).toBe(app.layout('id:sidebar')!.width);
  const lens = app.layout('id:search-toggle')!;
  expect([lens.width, lens.height]).toEqual([36, 34]);
  expect(app.viewStyle('id:search-toggle')!.cornerRadii).toEqual([17, 17, 17, 17]);
  const zoom = app.viewStyle('label:Zoom')!;
  expect(zoom.backgroundColor).toBeUndefined();
  expect(zoom.cornerRadii).toEqual([22, 22, 22, 22]);
  await app.waitFor('id:sidebar-switch');
  expect(app.viewStyle('id:sidebar-switch')!.cornerRadii).toEqual([15, 15, 15, 15]);
  const sidebar = app.layout('id:sidebar')!;
  const switcher = app.layout('id:sidebar-switch')!;
  expect(switcher.y + switcher.height).toBe(sidebar.y + sidebar.height - 10);
});

test('with Liquid Glass off the chrome stays translucent over the window material', async () => {
  const app = await openOutlined({
    storage: { preferences: JSON.stringify({ interfaceStyle: 'default' }) },
  });
  await app.waitFor('id:titlebar-solid');
  expect(app.viewStyle('id:sidebar')!.backgroundColor).toBe('#edecebb8');
  expect(app.viewStyle('id:titlebar-solid')!.backgroundColor).toBe('#f7f7f9a3');
  expect(app.viewStyle('id:app')!.backgroundColor).toBeUndefined();
});

test('with Reduce transparency on the chrome turns opaque, as in Electron', async () => {
  const app = await openOutlined({
    storage: { preferences: JSON.stringify({ reduceTransparency: true }) },
  });
  await app.waitFor('id:titlebar-solid');
  expect(app.shows('id:titlebar-blur')).toBe(false);
  expect(app.shows('id:titlebar-wash-page')).toBe(false);
  expect(app.viewStyle('id:titlebar-solid')!.backgroundColor).toBe('#fcfcfcff');
  expect(app.viewStyle('id:sidebar')!.backgroundColor).toBe('#edecebff');
  expect(app.viewStyle('id:app')!.backgroundColor).toBe('#fcfcfcff');
  expect(app.viewStyle('label:Zoom')!.backgroundColor).toBeDefined();
  expect(app.viewStyle('id:search-toggle')!.backgroundColor).toBeDefined();
  await app.waitFor('id:sidebar-switch');
  expect(app.viewStyle('id:sidebar-switch')!.backgroundColor).toBeDefined();
});

test('greys the chapters read, and remembers them for the document', async () => {
  const app = await openOutlined();
  await app.press('text:Contents');
  await app.waitFor('text:Gamma Chapter');
  const text = app.spanStyle('text:Gamma Chapter')!.color;
  await app.waitUntil(() => app.spanStyle('text:Alpha Chapter')!.color !== text);
  await app.press('text:Gamma Chapter');
  await app.waitFor('text:Page 3 of 3');
  await app.waitUntil(() => app.spanStyle('text:Gamma Chapter')!.color !== text);
  expect(app.spanStyle('text:Beta Chapter')!.color).toBe(text);
  await app.waitUntil(() =>
    Object.keys(app.storage()).some((key) => key.startsWith('read-chapters:')),
  );
  const key = Object.keys(app.storage()).find((name) => name.startsWith('read-chapters:'))!;
  expect(JSON.parse(app.storage()[key]!)).toHaveLength(2);
  await app.keyboard.press('mod+w');
  await app.waitFor('text:Open PDF…');
  await app.press('label:Open chapters');
  await app.waitFor('text:Page 3 of 3');
  await app.press('text:Contents');
  await app.waitFor('text:Gamma Chapter');
  await app.waitUntil(() => app.spanStyle('text:Gamma Chapter')!.color !== text);
  expect(app.spanStyle('text:Beta Chapter')!.color).toBe(text);
});

test('with less motion the chrome changes at once', async () => {
  const app = await openOutlined({
    reducedMotion: true,
    storage: { preferences: JSON.stringify({ display: { windowMode: 'tabs' } }) },
  });
  await app.keyboard.press('mod+b');
  expect(app.shows('id:sidebar')).toBe(false);
  await app.keyboard.press('mod+b');
  expect(app.viewStyle('id:sidebar')!.opacity ?? 1).toBe(1);
  await app.keyboard.press('mod+t');
  expect(app.viewStyle('id:tab-bar')!.opacity ?? 1).toBe(1);
});

test('a chapter with others under it folds from its arrow or a double click, as in Electron', async () => {
  const app = await openOutlined({}, true);
  await app.waitFor('id:sidebar-tab-outline');
  await app.press('id:sidebar-tab-outline');
  await app.waitFor('id:outline-toggle-0');
  expect(app.shows('id:outline-toggle-1')).toBe(false);
  expect(app.shows('text:Beta Chapter')).toBe(true);
  await app.press('id:outline-toggle-0');
  expect(app.shows('text:Beta Chapter')).toBe(false);
  expect(app.accessibility('id:outline-toggle-0')?.expanded).toBe(false);
  await app.press('text:Alpha Chapter');
  await app.press('text:Alpha Chapter');
  expect(app.shows('text:Gamma Chapter')).toBe(true);
});

test('the page gallery covers the sidebar, as Electron’s does', async () => {
  const app = await openOutlined();
  await app.press('id:thumbnail-1');
  await app.press('id:thumbnail-1');
  await app.waitFor('id:gallery');
  expect(app.layout('id:gallery')!.x).toBe(0);
  expect(app.layout('id:gallery')!.width).toBe(WIDTH);
});
