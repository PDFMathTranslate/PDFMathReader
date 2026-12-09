import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mapCompactedCrop,
  normalizeCrop,
  renderFrame,
  renderPixelRatio,
} from '../../src/features/reader/render-resolution.mjs';

const fullPage = {
  fullWidth: 3000,
  fullHeight: 5000,
};

test('renderFrame preserves full-page coordinates when crop is zero', () => {
  const expected = {
    x: 0,
    y: 0,
    width: fullPage.fullWidth,
    height: fullPage.fullHeight,
    ...fullPage,
  };

  assert.deepEqual(renderFrame(fullPage.fullWidth, fullPage.fullHeight), expected);
  assert.deepEqual(renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: 0, y: 0 }), expected);
});

test('renderFrame returns the centered retained area in original page coordinates', () => {
  assert.deepEqual(renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: 0.5, y: 0.2 }), {
    x: 750,
    y: 500,
    width: 1500,
    height: 4000,
    ...fullPage,
  });
});

test('manual crop boundaries map through compacted page bands', () => {
  const page = { height: 150, paragraphCompaction: [{ start: 150, end: 200 }] };
  assert.deepEqual(mapCompactedCrop({ top: 0.2, bottom: 0.1 }, page), {
    left: 0,
    right: 0,
    top: 40 / 150,
    bottom: 0,
    x: 0,
    y: 40 / 150,
  });
  const frame = renderFrame(300, 150, { top: 0.2, bottom: 0.1 }, page);
  assert.deepEqual(
    {
      x: frame.x,
      y: frame.y,
      width: frame.width,
      fullWidth: frame.fullWidth,
      fullHeight: frame.fullHeight,
    },
    { x: 0, y: 40, width: 300, fullWidth: 300, fullHeight: 150 },
  );
  assert.ok(Math.abs(frame.height - 110) < 1e-9);
});

test('mapped crop retains valid large fractions after an interior compacted band', () => {
  const page = { height: 160, paragraphCompaction: [{ start: 100, end: 140 }] },
    crop = mapCompactedCrop({ top: 0.4, bottom: 0.4 }, page);
  assert.deepEqual(normalizeCrop(crop), crop);
  assert.equal(crop.top, 0.5);
  assert.equal(crop.bottom, 0.375);
  assert.equal(crop.y, 0.875);
  assert.deepEqual(renderFrame(300, 160, { top: 0.4, bottom: 0.4 }, page), {
    x: 0,
    y: 80,
    width: 300,
    height: 20,
    fullWidth: 300,
    fullHeight: 160,
  });
});

test('crop inside a collapsed band keeps a positive render frame', () => {
  const page = { height: 40, paragraphCompaction: [{ start: 20, end: 80 }] },
    frame = renderFrame(300, 40, { top: 0.3, bottom: 0.3 }, page);
  assert.ok(frame.height > 0);
  assert.ok(frame.height <= 1.000001);
});

test('renderFrame clamps finite crop fractions to the supported range', () => {
  const lowHigh = renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: -0.1, y: 1.1 });
  assert.deepEqual(
    { x: lowHigh.x, y: lowHigh.y, width: lowHigh.width },
    { x: 0, y: 2000, width: 3000 },
  );
  assert.ok(Math.abs(lowHigh.height - 1000) < 1e-9);

  const capped = renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: 0.8, y: 0.8 });
  assert.deepEqual({ x: capped.x, y: capped.y }, { x: 1200, y: 2000 });
  assert.ok(Math.abs(capped.width - 600) < 1e-9);
  assert.ok(Math.abs(capped.height - 1000) < 1e-9);
});

test('cropping raises the bitmap DPR available under the 64 MiB visible-page budget', () => {
  const full = renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: 0, y: 0 });
  const cropped = renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: 0.5, y: 0.2 });
  const fullDpr = renderPixelRatio(full.width, full.height, 2, true);
  const croppedDpr = renderPixelRatio(cropped.width, cropped.height, 2, true);
  const budget = 64 * 1024 * 1024;
  const bytes = (frame, dpr) => frame.width * frame.height * dpr * dpr * 4;

  assert.deepEqual(renderFrame(fullPage.fullWidth, fullPage.fullHeight, { x: 0, y: 0 }), full);
  assert.equal(fullDpr, renderPixelRatio(fullPage.fullWidth, fullPage.fullHeight, 2, true));
  assert.ok(croppedDpr > fullDpr, `${croppedDpr} should exceed ${fullDpr}`);
  assert.ok(bytes(full, fullDpr) <= budget * 1.000001);
  assert.ok(bytes(cropped, croppedDpr) <= budget * 1.000001);
});

test('a fit-width Retina page keeps its full ratio while scrolling', () => {
  assert.equal(renderPixelRatio(990, 1111, 2, false), 2);
  assert.equal(renderPixelRatio(990, 1111, 2, false), renderPixelRatio(990, 1111, 2, true));
});
