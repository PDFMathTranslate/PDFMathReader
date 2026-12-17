import { describe, expect, open, test } from 'nsh/test';
import type { App } from 'nsh/test';
import type { PageText } from 'pdf-native';
import {
  caretAt,
  highlightShapes,
  markerPositions,
  mergeBoxes,
  prepare,
  rangeBoxes,
  selectedText,
  wipeTimings,
  wordRange,
} from '../src/annotations/geometry';

/** Two lines of 10-point-wide glyphs: `ab-` at y 10 and `cd` at y 30, on
 * a 100 by 200 page. */
function sample(turns = 0): PageText {
  const upright = [
    [0, 10, 10, 12],
    [10, 10, 10, 12],
    [20, 10, 10, 12],
    [0, 0, 0, 0],
    [0, 30, 10, 12],
    [10, 30, 10, 12],
  ];
  const turn = ([x, y, w, h]: number[]) => {
    if (w === 0) return [0, 0, 0, 0];
    if (turns === 1) return [200 - y - h, x, h, w];
    return [x, y, w, h];
  };
  const lines = [
    { start: 0, end: 3, box: [0, 10, 30, 12] },
    { start: 4, end: 6, box: [0, 30, 20, 12] },
  ].map((line) => {
    const [x, y, w, h] = turn(line.box);
    return { start: line.start, end: line.end, x, y, w, h };
  });
  return { text: 'ab-\ncd', glyphs: upright.flatMap(turn), lines, turns };
}

describe('geometry', () => {
  test('a caret goes to the nearest line, before the glyph whose middle is right of it', () => {
    const page = prepare(sample(), 100, 200);
    expect(caretAt(page, 4, 16)).toBe(0);
    expect(caretAt(page, 6, 16)).toBe(1);
    expect(caretAt(page, 90, 14)).toBe(3);
    expect(caretAt(page, 12, 33)).toBe(5);
    expect(caretAt(page, 12, 27)).toBe(5);
  });

  test('ranges give a box per line and copy without the line-end hyphen', () => {
    const page = prepare(sample(), 100, 200);
    expect(rangeBoxes(page, 1, 5)).toEqual([
      { x: 10, y: 10, width: 20, height: 12 },
      { x: 0, y: 30, width: 10, height: 12 },
    ]);
    expect(selectedText(page, 0, 6)).toBe('abcd');
    expect(wordRange(page, 1)).toEqual([0, 2]);
  });

  test('rotated pages hit test in their upright frame', () => {
    const page = prepare(sample(1), 200, 100);
    expect(caretAt(page, 200 - 16, 6)).toBe(1);
    expect(rangeBoxes(page, 0, 2)).toEqual([{ x: 178, y: 0, width: 12, height: 20 }]);
  });

  test('boxes on one line merge, columns stay apart', () => {
    expect(
      mergeBoxes([
        { x: 0, y: 0, width: 10, height: 10 },
        { x: 12, y: 1, width: 10, height: 10 },
        { x: 200, y: 0, width: 10, height: 10 },
      ]),
    ).toEqual([
      { x: 0, y: 0, width: 22, height: 11 },
      { x: 200, y: 0, width: 10, height: 10 },
    ]);
  });

  test('highlight shapes are padded and cut between touching lines', () => {
    const shapes = highlightShapes(
      [
        { x: 0, y: 0, width: 50, height: 10 },
        { x: 0, y: 11, width: 50, height: 10 },
      ],
      1,
    );
    expect(shapes[0]).toEqual({ x: -2, y: -2, width: 54, height: 10.5 });
    expect(shapes[1].y).toBe(12.5);
    expect(shapes[1].y - (shapes[0].y + shapes[0].height)).toBe(4);
  });

  test('wipes split 320 ms by width, markers stack inside the page', () => {
    expect(wipeTimings([100, 300])).toEqual([
      { delay: 0, duration: 80 },
      { delay: 80, duration: 240 },
    ]);
    expect(markerPositions([10, 12, 500], 580, 600, 520)).toEqual([
      { x: 566, y: 10 },
      { x: 566, y: 50 },
      { x: 566, y: 486 },
    ]);
  });
});

async function openPage(seed: string): Promise<App> {
  const app = await open('./annotations-harness.tsx', {
    storage: { seed },
    width: 800,
    height: 900,
    platform: 'macos',
  });
  await app.waitFor('id:text-surface-1');
  await app.wait(300);
  return app;
}

/** Drags from the middle of the page (inside `The estimator … com-`) one
 * line down, into `bination of control units …`. */
async function selectAcrossTwoLines(app: App) {
  await app.drag('id:text-surface-1', { x: 0, y: 16 });
  await app.waitFor('id:highlight-toolbar');
}

describe('the page', () => {
  test('a drag selects text, shows the toolbar and copies it joined', async () => {
    const app = await openPage(`select-${Date.now()}`);
    await selectAcrossTwoLines(app);
    expect(app.count('id:selection-rect')).toBe(2);
    expect(app.count('id:delete-highlight')).toBe(0);
    await app.keyboard.press('mod+c');
    const copied = app.clipboard() ?? '';
    expect(copied).toContain('combination of');
    expect(copied).not.toContain('\n');
    await app.keyboard.press('escape');
    expect(app.shows('id:highlight-toolbar')).toBe(false);
  });

  test('a swatch makes a highlight that is kept for the document', async () => {
    const seed = `keep-${Date.now()}`;
    const app = await openPage(seed);
    expect(app.texts()).toContain('none');
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-2');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    expect(app.count('id:selection-rect')).toBe(0);
    expect(app.shows('id:highlight-toolbar')).toBe(false);
    expect(app.texts()).toContain('has');
    await app.press('id:toggle-visible');
    expect(app.count('id:highlight')).toBe(0);
    await app.wait(300);

    const again = await openPage(seed);
    await again.waitUntil(() => again.count('id:highlight') === 2);
    expect(again.texts()).toContain('has');
  });

  test('pressing a highlight recolours it and deletes it on the second trash press', async () => {
    const app = await openPage(`delete-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-1');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    await app.press('id:text-surface-1', { position: { x: 350, y: 400 } });
    await app.waitFor('id:delete-highlight');
    await app.press('id:swatch-4');
    expect(app.count('id:highlight')).toBe(2);
    await app.press('id:delete-highlight');
    expect(app.count('id:highlight')).toBe(2);
    expect(app.texts()).toContain('?');
    await app.press('id:delete-highlight');
    await app.waitUntil(() => app.count('id:highlight') === 0);
    expect(app.texts()).toContain('none');
  });

  test('a comment is saved with its highlight and shown from its marker', async () => {
    const app = await openPage(`comment-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:comment-highlight');
    await app.waitFor('id:comment-editor');
    await app.type('id:comment-input', 'Weights come from the pre-period fit.');
    await app.press('id:comment-save');
    await app.waitFor('id:comment-marker');
    expect(app.shows('id:comment-editor')).toBe(false);
    await app.press('id:comment-marker');
    await app.waitFor('id:comment-reader');
    expect(app.texts()).toContain('Original highlight');
    expect(app.texts()).toContain('Weights come from the pre-period fit.');
  });

  test('a zoom hides the toolbar', async () => {
    const app = await openPage(`zoom-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:zoom');
    expect(app.shows('id:highlight-toolbar')).toBe(false);
  });
});
