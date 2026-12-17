import { open, test } from 'nsh/test';

/** Edit › Rotate Current Page and Align Page Widths / Heights on a real PDF whose cover is shaped
 * unlike its other pages, each undone in the page gallery. Electron ships no shortcut for these
 * commands; the test binds its own through the stored preferences and presses them, as the menu
 * items answer to them. With `--target macos` it also saves screenshots. The PDF is
 * `.shots/ref/abadie.pdf` beside this directory, found from the test's own path. */
const PDF = new URL('../.shots/ref/abadie.pdf', import.meta.url.replace(/^asset:/, 'file://')).href;
const BINDINGS = { rotatePage: 'mod+alt+r', alignWidths: 'mod+alt+w', alignHeights: 'mod+alt+j' };

test('Rotate Current Page and Align Page Widths and Heights, each undone in the gallery', async () => {
  const app = await open('../App.tsx', {
    platform: 'macos',
    storage: { preferences: JSON.stringify({ general: { shortcutBindings: BINDINGS } }) },
  });
  const shot = (path: string) => app.screenshot(path).catch(() => undefined);
  await app.waitFor('text:Open PDF…', { timeout: 10000 });
  await app.dropFiles('id:app', [PDF]);
  await app.waitFor('id:page-2', { timeout: 30000 });
  const frame = (page: number) => app.layout(`id:page-${page}`)!;
  const ratio = (page: number) => frame(page).height / frame(page).width;
  const near = (a: number, b: number, tolerance = 0.02) => Math.abs(a - b) <= tolerance * b;
  const cover = ratio(1);
  const widths = frame(1).width / frame(2).width;
  const rotated = () => near(ratio(1), 1 / cover);
  const sameWidths = () => near(frame(1).width, frame(2).width);
  const sameHeights = () => near(frame(1).height, frame(2).height);

  /** Opens the gallery with a double press on the first thumbnail, once it shows: just after an
   * edit the thumbnail list lays its resized thumbnails out again and shows none for a moment. */
  const undoInGallery = async () => {
    await app.waitFor('id:thumbnail-1', { timeout: 10000 });
    await app.press('id:thumbnail-1');
    await app.press('id:thumbnail-1');
    await app.waitFor('id:gallery-status', { state: 'gone', timeout: 10000 });
    await app.waitFor('id:gallery-page-1', { timeout: 10000 });
    await app.keyboard.press('mod+z');
    await app.waitUntil(() => app.texts().includes('Page Edit Undone'), { timeout: 20000 });
    await app.keyboard.press('escape');
    await app.waitFor('id:page-1', { timeout: 10000 });
  };

  await app.keyboard.press('mod+alt+r');
  await app.waitUntil(rotated, { timeout: 20000 });
  await shot('.shots/menus-pageedit-rotated.png');

  await app.keyboard.press('mod+alt+w');
  await app.waitUntil(() => sameWidths() && rotated(), { timeout: 20000 });
  await shot('.shots/menus-pageedit-aligned.png');
  await undoInGallery();
  await app.waitUntil(() => rotated() && !sameWidths(), { timeout: 20000 });

  await app.keyboard.press('mod+alt+j');
  await app.waitUntil(() => sameHeights() && rotated(), { timeout: 20000 });
  await shot('.shots/menus-pageedit-heights.png');
  await undoInGallery();
  await app.waitUntil(() => rotated() && !sameHeights(), { timeout: 20000 });

  await undoInGallery();
  await app.waitUntil(
    () => near(ratio(1), cover) && near(frame(1).width / frame(2).width, widths),
    {
      timeout: 20000,
    },
  );
  await shot('.shots/menus-pageedit-undone.png');
}, 240_000);
