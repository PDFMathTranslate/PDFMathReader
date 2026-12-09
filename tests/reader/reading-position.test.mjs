import assert from 'node:assert/strict';
import test from 'node:test';
import {
  anchoredParagraphTarget,
  findVisibleParagraphAnchor,
} from '../../src/features/reader/reading-position.mjs';

test('anchors prose boxes even when the backend marks them as math', () => {
  const page = {
    blocks: [
      {
        id: 'prose',
        math: true,
        sourceBox: { x: 20, y: 40, width: 200, height: 16 },
        translatedBox: { x: 20, y: 90, width: 200, height: 16 },
      },
      {
        id: 'formula',
        math: true,
        isFormula: true,
        sourceBox: { x: 20, y: 60, width: 200, height: 16 },
        translatedBox: { x: 20, y: 110, width: 200, height: 16 },
      },
    ],
  };
  assert.deepEqual(
    findVisibleParagraphAnchor(page, {
      pageTop: 0,
      viewportTop: 80,
      viewportBottom: 120,
      viewportLeft: 0,
      viewportRight: 300,
      translated: true,
    }),
    { blockId: 'prose', offsetY: 10, blockHeight: 16 },
  );
  assert.equal(
    findVisibleParagraphAnchor(page, { pageTop: 0, viewportTop: 20, viewportBottom: 60 }).offsetY,
    20,
  );
});

test('clips paragraphs to a page frame without changing the viewport origin', () => {
  const page = {
    blocks: [
      { id: 'above-frame', x: 20, y: 20, width: 100, height: 20 },
      { id: 'visible', x: 20, y: 80, width: 100, height: 20 },
    ],
  };
  assert.deepEqual(
    findVisibleParagraphAnchor(page, {
      pageTop: 0,
      pageLeft: 0,
      viewportTop: 0,
      viewportBottom: 100,
      clipTop: 70,
      clipBottom: 100,
      viewportLeft: 0,
      viewportRight: 200,
    }),
    { blockId: 'visible', offsetY: 80, blockHeight: 20 },
  );
});

test('keeps a partially visible tall paragraph at its original screen offset', () => {
  const anchor = findVisibleParagraphAnchor(
    { blocks: [{ id: 'tall', x: 0, y: -40, width: 200, height: 240 }] },
    { pageTop: 0, viewportTop: 0, viewportBottom: 100, viewportLeft: 0, viewportRight: 200 },
  );
  assert.deepEqual(anchor, { blockId: 'tall', offsetY: -40, blockHeight: 240 });
  assert.equal(anchoredParagraphTarget(anchor, 30, 20), 30 + (40 / 240) * 20);
});
