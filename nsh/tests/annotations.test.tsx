import { describe, expect, open, test } from 'nsh/test';
import type { App } from 'nsh/test';
import type { PageText } from 'pdf-native';
import {
  caretAt,
  highlightShapes,
  markerPositions,
  maskText,
  mergeBoxes,
  prepare,
  rangeBoxes,
  selectedText,
  wipeTimings,
  wordRange,
} from '../src/annotations/geometry';
import { createShake, stepTether, type Tether, updateShake } from '../src/annotations/gesture';
import { blockAt, prepareTranslation } from '../src/annotations/translated-text';
import type { ShownParagraph } from '../src/translation/state';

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

  test('a point right of a short line, within its height, stays on that line', () => {
    const page = prepare(sample(), 100, 200);
    expect(caretAt(page, 90, 31)).toBe(6);
    expect(caretAt(page, 90, 25)).toBe(3);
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

  test('text under a translation cover can be neither hit nor selected', () => {
    const page = maskText(prepare(sample(), 100, 200), [{ x: 0, y: 25, width: 100, height: 30 }]);
    expect(page.lines.map((line) => [line.start, line.end])).toEqual([[0, 3]]);
    expect(caretAt(page, 12, 33)).toBe(1);
    expect(selectedText(page, 0, 6)).toBe('ab-');
  });
});

describe('translated text', () => {
  const paragraph = (id: number, text: string, lines: ShownParagraph['lines']): ShownParagraph => ({
    id,
    language: 'Simplified Chinese',
    text,
    cover: { x: 0, y: lines[0].box.y - 2, width: 200, height: 40 },
    lines,
    fontSize: 10,
    fontWeight: 400,
  });
  const measure = (text: string) => (/\s/u.test(text) ? 2 : /[a-z]/u.test(text) ? 5 : 10);
  const shown = [
    paragraph(4, '合成控制法比较', [
      { text: '合成控制', box: { x: 10, y: 100, width: 80, height: 12 } },
      { text: '法比较', box: { x: 10, y: 112, width: 60, height: 12 } },
    ]),
    paragraph(7, 'ab cd', [{ text: 'ab cd ', box: { x: 10, y: 140, width: 22, height: 12 } }]),
  ];

  test('each laid-out line splits its box by the measured widths', () => {
    const text = prepareTranslation(shown, 600, 800, measure);
    expect(text.text).toBe('合成控制法比较\nab cd');
    expect(text.lines.map((line) => [line.start, line.end, line.paragraph])).toEqual([
      [0, 4, false],
      [4, 7, false],
      [8, 13, true],
    ]);
    expect(text.glyphs[1]).toEqual({ x: 30, y: 100, width: 20, height: 12 });
    expect(text.glyphs[10]).toEqual({ x: 20, y: 140, width: 2, height: 12 });
    expect(caretAt(text, 52, 118)).toBe(6);
    expect(blockAt(text, 9)?.id).toBe(7);
    expect(blockAt(text, 7)).toBeUndefined();
  });

  test('a copy joins wrapped Chinese without spaces and paragraphs by a line break', () => {
    const text = prepareTranslation(shown, 600, 800, measure);
    expect(selectedText(text, 2, 6)).toBe('控制法比');
    expect(selectedText(text, 0, 13)).toBe('合成控制法比较\nab cd');
    expect(rangeBoxes(text, 2, 6)).toEqual([
      { x: 50, y: 100, width: 40, height: 12 },
      { x: 10, y: 112, width: 40, height: 12 },
    ]);
  });
});

describe('gestures', () => {
  test('four alternating legs of 12 points along one axis are a shake', () => {
    const shake = createShake(100, 100);
    for (const x of [115, 100, 114]) expect(updateShake(shake, x, 100)).toBe(false);
    expect(updateShake(shake, 101, 100)).toBe(true);
    const tremble = createShake(100, 100);
    for (let turn = 0; turn < 10; turn++) updateShake(tremble, 100 + (turn % 2) * 10, 100);
    expect(tremble.recognized).toBe(false);
  });

  test('a held annotation stays within 14 points and settles back once let go', () => {
    const still = {
      id: 'a',
      anchorX: 0,
      anchorY: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      stretch: 0,
      tilt: 0,
    };
    let pulled: Tether | null = { ...still, tx: 40, ty: 0 };
    for (let step = 0; step < 120; step++) pulled = stepTether(pulled!, 1 / 60, true);
    expect(Math.hypot(pulled!.x, pulled!.y)).toBeLessThan(14.001);
    expect(pulled!.x).toBeGreaterThan(13);
    pulled = { ...pulled!, tx: 0, ty: 0 };
    let steps = 0;
    while (pulled && steps++ < 600) pulled = stepTether(pulled, 1 / 60, false);
    expect(pulled).toBe(null);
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
    expect(app.texts()).toContain('Copied');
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
    expect(app.texts()).toContain('Original Comment');
    expect(app.texts()).toContain('Weights come from the pre-period fit.');
  });

  test('a zoom hides the toolbar', async () => {
    const app = await openPage(`zoom-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:zoom');
    // The toolbar fades out over its exit motion; it must be gone once that ends.
    await app.waitFor('id:highlight-toolbar', { state: 'gone', timeout: 2000 });
  });

  test('a comment is kept as it is typed, and none is made when nothing is', async () => {
    const seed = `typed-${Date.now()}`;
    const app = await openPage(seed);
    await selectAcrossTwoLines(app);
    await app.press('id:comment-highlight');
    await app.waitFor('id:comment-editor');
    await app.press('id:comment-close');
    await app.waitFor('id:comment-editor', { state: 'gone', timeout: 2000 });
    expect(app.count('id:highlight')).toBe(0);
    expect(app.texts()).toContain('none');

    await selectAcrossTwoLines(app);
    await app.press('id:comment-highlight');
    await app.waitFor('id:comment-editor');
    await app.type('id:comment-input', 'Half a thought');
    await app.press('id:comment-close');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    await app.wait(500);

    const again = await openPage(seed);
    await again.waitUntil(() => again.count('id:highlight') === 2);
    await again.press('id:comment-marker');
    await again.waitFor('id:comment-reader');
    expect(again.texts()).toContain('Half a thought');
  });

  test('a commented highlight stays one and shows its comment in the toolbar', async () => {
    const app = await openPage(`noted-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-2');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    await app.press('id:text-surface-1', { position: { x: 350, y: 400 } });
    await app.waitFor('id:comment-highlight');
    await app.press('id:comment-highlight');
    await app.waitFor('id:comment-editor');
    await app.type('id:comment-input', 'Check this');
    await app.press('id:comment-save');
    await app.waitFor('id:comment-marker');
    await app.press('id:comment-marker');
    await app.waitFor('id:toolbar-comment');
    expect(app.shows('id:delete-highlight')).toBe(true);
    expect(app.shows('id:comment-reader')).toBe(false);
  });

  test('the focus outlives the toolbar: ⌘C copies the highlight, Delete twice removes it', async () => {
    const app = await openPage(`focus-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-1');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    await app.press('id:text-surface-1', { position: { x: 350, y: 400 } });
    await app.waitFor('id:delete-highlight');
    await app.waitFor('id:highlight-toolbar', { state: 'gone', timeout: 6000 });
    await app.keyboard.press('mod+c');
    expect(app.clipboard() ?? '').toContain('combination of');
    await app.keyboard.press('backspace');
    await app.wait(800);
    await app.keyboard.press('backspace');
    expect(app.count('id:highlight')).toBe(2);
    await app.keyboard.press('backspace');
    await app.waitUntil(() => app.count('id:highlight') === 0);
    expect(app.count('id:highlight-erasing')).toBe(0);
    expect(app.texts()).toContain('none');
  });

  test('a press elsewhere on the page takes the focus away', async () => {
    const app = await openPage(`blur-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-1');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    await app.press('id:text-surface-1', { position: { x: 300, y: 700 } });
    await app.keyboard.press('backspace');
    await app.keyboard.press('backspace');
    await app.wait(300);
    expect(app.count('id:highlight')).toBe(2);
  });

  test('dragging a highlight moves it on its tether, selects nothing and lets it spring back', async () => {
    const app = await openPage(`drag-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-1');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    await app.wait(400);
    await app.drag('id:text-surface-1', { x: 30, y: 0 });
    expect(app.count('id:selection-rect')).toBe(0);
    expect(app.shows('id:highlight-toolbar')).toBe(false);
    expect(app.count('id:highlight')).toBe(2);
  });

  test('shaking a highlight to and fro twice removes it', async () => {
    const app = await openPage(`shake-${Date.now()}`);
    await selectAcrossTwoLines(app);
    await app.press('id:swatch-1');
    await app.waitUntil(() => app.count('id:highlight') === 2);
    const move = (x: number) => ({ type: 'move' as const, position: { x, y: 400 } });
    await app.touch([
      {
        id: 1,
        actions: [
          { type: 'down', target: 'id:text-surface-1', position: { x: 350, y: 400 } },
          ...[370, 350, 372, 350].map(move),
          { type: 'up' },
        ],
      },
    ]);
    await app.waitUntil(() => app.count('id:highlight') === 0);
    expect(app.texts()).toContain('none');
  });
});

const ORIGIN = 'http://127.0.0.1:5199';
const TRANSLATION =
  '合成控制法把处理组与对照组的加权组合相比较，权重来自干预前的拟合。Synthetic control 方法广泛用于比较案例研究。';

const PARAGRAPH = {
  id: 5,
  text: 'Lines 20 to 22',
  x: 72,
  y: 380,
  width: 400,
  height: 40,
  fontSize: 12,
  bold: false,
};

async function openTranslated(paragraphs: (typeof PARAGRAPH)[] = [PARAGRAPH]): Promise<App> {
  const app = await open('./annotations-translation-harness.tsx', {
    storage: { backend: JSON.stringify({ origin: ORIGIN, token: 't'.repeat(48) }) },
    network: {
      [`POST ${ORIGIN}/api/documents`]: () => ({ status: 201, body: { id: 'doc' } }),
      [`POST ${ORIGIN}/api/layout`]: () => ({
        body: { paragraphs },
      }),
      [`POST ${ORIGIN}/api/translate`]: (request: { body?: string | null }) =>
        JSON.parse(request.body ?? '{}').cacheOnly
          ? { status: 204, body: '' }
          : { body: { translation: TRANSLATION, cached: false } },
    } as never,
    width: 800,
    height: 900,
    platform: 'macos',
  });
  await app.waitUntil(() => app.texts().includes(TRANSLATION), { timeout: 15000 });
  await app.wait(300);
  return app;
}

describe('a translated paragraph', () => {
  test('selects and copies its own text, not the original under it', async () => {
    const app = await openTranslated();
    await app.drag('id:text-surface-1', { x: 80, y: 0 });
    await app.waitFor('id:highlight-toolbar');
    expect(app.count('id:selection-rect')).toBe(1);
    await app.keyboard.press('mod+c');
    const copied = app.clipboard() ?? '';
    expect(copied.length).toBeGreaterThan(1);
    expect(TRANSLATION.replace(/\s/gu, '')).toContain(copied.replace(/\s/gu, ''));
    expect(copied).not.toContain('Line');
  });

  test('a drag begun between two translated paragraphs selects the translation', async () => {
    const app = await openTranslated([
      { ...PARAGRAPH, id: 1, y: 30, height: 360, width: 460 },
      { ...PARAGRAPH, id: 2, y: 401, height: 359, width: 460 },
    ]);
    await app.drag('id:text-surface-1', { x: 80, y: 20 });
    await app.waitFor('id:highlight-toolbar');
    expect(app.count('id:selection-rect')).toBeGreaterThan(0);
  });

  test('a highlight on it is kept as a translation one and shows with the translation', async () => {
    const app = await openTranslated();
    await app.drag('id:text-surface-1', { x: 80, y: 0 });
    await app.waitFor('id:highlight-toolbar');
    await app.press('id:swatch-2');
    await app.waitUntil(() => app.count('id:highlight') === 1);
    expect(app.texts()).toContain('translation:5:Simplified Chinese');
    await app.press('id:toggle');
    await app.waitUntil(() => app.count('id:highlight') === 0);
    await app.press('id:toggle');
    await app.waitUntil(() => app.count('id:highlight') === 1, { timeout: 10000 });
  });
});
