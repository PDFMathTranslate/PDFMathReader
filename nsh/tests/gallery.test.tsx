import { describe, expect, open, test } from 'nsh/test';
import type { App } from 'nsh/test';
import { carryAnnotations, turnRects } from '../src/gallery/edits';
import {
  buildGalleryLayout,
  deletePages,
  galleryStep,
  menuGap,
  movePages,
  span,
} from '../src/gallery/order';

describe('arrangements', () => {
  test('moving a block into a gap', () => {
    expect(movePages(5, [0], 3)).toEqual([1, 2, 0, 3, 4]);
    expect(movePages(5, [3, 1], 0)).toEqual([1, 3, 0, 2, 4]);
    expect(movePages(5, [2], 2)).toBeNull();
    expect(movePages(5, [2], 3)).toBeNull();
    expect(movePages(5, [4], 5)).toBeNull();
  });

  test('deleting keeps at least one page', () => {
    expect(deletePages(4, [1, 2])).toEqual([0, 3]);
    expect(deletePages(2, [0, 1])).toBeNull();
    expect(deletePages(3, [])).toBeNull();
  });

  test('menu moves go one step or to an end', () => {
    expect(menuGap(6, [2, 3], 'move-first')).toBe(0);
    expect(movePages(6, [2, 3], menuGap(6, [2, 3], 'move-earlier'))).toEqual([0, 2, 3, 1, 4, 5]);
    expect(movePages(6, [2, 3], menuGap(6, [2, 3], 'move-later'))).toEqual([0, 1, 4, 2, 3, 5]);
    expect(menuGap(6, [2, 3], 'move-last')).toBe(6);
  });

  test('arrow keys walk the grid', () => {
    expect(galleryStep(4, 10, 5, 'ArrowUp')).toBe(1);
    expect(galleryStep(4, 10, 5, 'ArrowDown')).toBe(9);
    expect(galleryStep(4, 10, 7, 'ArrowDown')).toBe(9);
    expect(galleryStep(4, 10, 9, 'ArrowDown')).toBe(9);
    expect(galleryStep(4, 10, 0, 'ArrowLeft')).toBe(0);
    expect(galleryStep(4, 10, 3, 'End')).toBe(9);
    expect(span(4, 2)).toEqual([2, 3, 4]);
  });

  test('rows bottom-align pages of a 150-point tile', () => {
    const layout = buildGalleryLayout(
      [
        { width: 612, height: 792 },
        { width: 792, height: 612 },
      ],
      500,
    );
    expect(layout.columns).toBe(2);
    expect(layout.frames[0].width).toBe(150);
    expect(layout.frames[1].y + layout.frames[1].height).toBe(layout.rows[0].imageHeight);
  });
});

describe('annotations follow their pages', () => {
  const note = (id: string, page: number) => ({
    id,
    page,
    kind: 'highlight' as const,
    origin: 'source' as const,
    text: id,
    comment: '',
    color: '#FFFF00',
    rects: [{ x: 10, y: 20, width: 30, height: 5 }],
    createdAt: '',
    modifiedAt: '',
  });
  const size = { width: 100, height: 200 };

  test('moved pages keep ids, repeated and pasted pages get copies, deleted ones are dropped', () => {
    let next = 0;
    const carried = carryAnnotations(
      [
        { doc: 'a', page: 1, turns: 0, size },
        { doc: 'a', page: 1, turns: 0, size },
        { doc: 'b', page: 0, turns: 0, size },
      ],
      'a',
      new Map([
        ['a', [note('first', 0), note('second', 1)]],
        ['b', [note('other', 0)]],
      ]),
      () => `new-${next++}`,
    );
    expect(carried.map((item) => `${item.id}@${item.page}`)).toEqual([
      'second@0',
      'new-0@1',
      'new-1@2',
    ]);
  });

  test('a quarter turn turns the rects with the page', () => {
    expect(turnRects([{ x: 10, y: 20, width: 30, height: 5 }], size, 1)).toEqual([
      { x: 175, y: 10, width: 5, height: 30 },
    ]);
    expect(turnRects([{ x: 10, y: 20, width: 30, height: 5 }], size, 4)).toEqual([
      { x: 10, y: 20, width: 30, height: 5 },
    ]);
  });
});

async function openGallery(): Promise<App> {
  const app = await open('./gallery-harness.tsx', {
    storage: { seed: `gallery-${Date.now()}-${Math.random()}` },
    width: 1000,
    height: 900,
    platform: 'macos',
  });
  await app.waitFor('id:gallery-page-5', { timeout: 15000 });
  await app.waitUntil(() => status(app).includes('order 1,2,3,4,5'), { timeout: 15000 });
  return app;
}

function status(app: App): string {
  return app.texts().find((text) => text.startsWith('order') || text.startsWith('loading')) ?? '';
}

function selected(app: App): number[] {
  return [1, 2, 3, 4, 5, 6, 7].filter(
    (page) =>
      app.shows(`id:gallery-page-${page}`) &&
      app.accessibility(`id:gallery-page-${page}`)?.selected === true,
  );
}

/** Waits until the status shows `text` and no edit is saving, as the gallery drops edit
 * commands (⌘D, ⌘V, Delete…) while one is. */
async function until(app: App, text: string) {
  await app.waitUntil(() => status(app).includes(text) && status(app).endsWith('edit idle'), {
    timeout: 15000,
  });
}

describe('the gallery', () => {
  test('clicks select, Shift extends and the arrow keys move', async () => {
    const app = await openGallery();
    expect(selected(app)).toEqual([1]);
    await app.press('id:gallery-page-3');
    expect(selected(app)).toEqual([3]);
    await app.keyboard.down('shift');
    await app.press('id:gallery-page-5');
    await app.keyboard.up('shift');
    expect(selected(app)).toEqual([3, 4, 5]);
    await app.keyboard.down('mod');
    await app.press('id:gallery-page-4');
    await app.keyboard.up('mod');
    expect(selected(app)).toEqual([3, 5]);
    await app.keyboard.press('left');
    expect(selected(app)).toEqual([3]);
    await app.keyboard.press('shift+right');
    expect(selected(app)).toEqual([3, 4]);
    await app.keyboard.press('mod+a');
    expect(selected(app)).toEqual([1, 2, 3, 4, 5]);
  });

  test('dragging a page reorders, and undo and redo switch the saved documents', async () => {
    const app = await openGallery();
    const from = app.layout('id:gallery-page-1')!;
    const to = app.layout('id:gallery-page-3')!;
    await app.drag('id:gallery-page-1', {
      x: to.x + to.width * 0.8 - (from.x + from.width / 2),
      y: to.y + to.height / 3 - (from.y + from.height / 2),
    });
    await until(app, 'order 2,3,1,4,5 notes kept@3');
    expect(status(app)).toContain('first gone');
    expect(selected(app)).toEqual([3]);
    await app.waitFor('text:Page Changes Saved');
    await app.keyboard.press('mod+z');
    await until(app, 'order 1,2,3,4,5 notes kept@1');
    expect(status(app)).toContain('first listed');
    await app.keyboard.press('mod+shift+z');
    await until(app, 'order 2,3,1,4,5 notes kept@3');
  });

  test('delete, copy and paste, duplicate and the context menu edit pages', async () => {
    const app = await openGallery();
    await app.press('id:gallery-page-2');
    await app.keyboard.press('backspace');
    await until(app, 'order 1,3,4,5 notes kept@1');
    expect(selected(app)).toEqual([2]);
    await app.press('id:gallery-page-1');
    await app.keyboard.press('mod+c');
    await app.press('id:gallery-page-4');
    await app.keyboard.press('mod+v');
    await until(app, 'order 1,3,4,5,1 notes kept@1,copy@5');
    expect(selected(app)).toEqual([5]);
    await app.press('id:gallery-page-2');
    await app.keyboard.press('mod+d');
    await until(app, 'order 1,3,1,4,5,1');
    await app.rightClick('id:gallery-page-1');
    await app.waitFor('id:glass-menu');
    expect(app.shows('label:Move to End')).toBe(true);
    await app.press('label:Move to End');
    await until(app, 'order 3,1,4,5,1,1');
    await app.keyboard.press('mod+z');
    await until(app, 'order 1,3,1,4,5,1');
  });

  test('a double click reads the page', async () => {
    const app = await openGallery();
    await app.press('id:gallery-page-4');
    await app.press('id:gallery-page-4');
    await until(app, 'mode pages page 4');
    expect(app.shows('text:reading')).toBe(true);
  });

  test('undoing a delete brings the page back between its neighbours', async () => {
    const app = await openGallery();
    await app.press('id:gallery-page-2');
    await app.keyboard.down('shift');
    await app.press('id:gallery-page-3');
    await app.keyboard.up('shift');
    await app.keyboard.press('backspace');
    await until(app, 'order 1,4,5 notes kept@1');
    expect(app.shows('id:gallery-page-4')).toBe(false);
    await app.keyboard.press('mod+z');
    await until(app, 'order 1,2,3,4,5 notes kept@1');
    expect(app.shows('id:gallery-page-5')).toBe(true);
    expect(selected(app)).toEqual([2, 3]);
    await app.keyboard.press('mod+shift+z');
    await until(app, 'order 1,4,5');
  });

  /** Dragged down and to the left: on `--target macos`, `app.drag` down and to the right across
   * rows loses its drop (AppKit stops sending drag updates and the session never ends; 8 of 8
   * tries, while down-left, up-right and same-row drags drop), a limit of the harness's input. */
  test('a page dragged into the next row moves there and back with undo', async () => {
    const app = await openGallery();
    const from = app.layout('id:gallery-page-4')!;
    const to = app.layout('id:gallery-page-5')!;
    expect(to.y).toBeGreaterThan(from.y);
    await app.drag('id:gallery-page-4', {
      x: to.x + to.width * 0.8 - (from.x + from.width / 2),
      y: to.y + to.height / 3 - (from.y + from.height / 2),
    });
    await until(app, 'order 1,2,3,5,4 notes kept@1');
    expect(selected(app)).toEqual([5]);
    await app.keyboard.press('mod+z');
    await until(app, 'order 1,2,3,4,5 notes kept@1');
    expect(selected(app)).toEqual([4]);
  });
});
