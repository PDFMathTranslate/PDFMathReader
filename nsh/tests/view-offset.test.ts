import { expect, test } from 'nsh/test';
import { viewFromElectron, viewToElectron } from '../src/navigation/view-offset';

const NONE = { left: 0, right: 0, top: 0, bottom: 0 };
const close = (a: number, b: number) => expect(Math.abs(a - b) < 1e-9).toBe(true);

/** What Electron's `readingView` measures: an 800-point page at 150%, cropped 10% at the top and
 * 30% at the bottom, with the line 400 points down the whole page at the top of the window. */
const zoom = 1.5;
const height = 800;
const crop = { left: 0, right: 0, top: 0.1, bottom: 0.3 };
const boxHeight = height * zoom * 0.6;
const boxTop = -(400 - height * crop.top) * zoom;
const electron = {
  page: 3,
  offsetX: 0,
  offsetY: (0 - boxTop) / boxHeight,
  zoom,
  fit: 'manual' as const,
  direction: 'vertical' as const,
  columns: 2 as const,
  sidebar: false,
  showTranslations: true,
  cropTop: crop.top,
  cropBottom: crop.bottom,
};

test('a position Electron measured is the same line here', () => {
  const here = viewFromElectron(electron, NONE);
  expect(here.view.page).toBe(2);
  close(here.view.offsetY, 400 / height);
  expect(here.zoom).toBe(1.5);
  expect(here.pagesPerRow).toBe(2);
});

test('it goes back to Electron as it came', () => {
  const back = viewToElectron(viewFromElectron(electron, NONE));
  close(back.offsetY, electron.offsetY);
  expect(back.page).toBe(3);
  expect(back.fit).toBe('manual');
  expect(back.cropY).toBe(0.4);
});

test('scrolling into an uncropped page is positive in both apps', () => {
  const here = viewFromElectron(
    { ...electron, cropTop: 0, cropBottom: 0, offsetY: 0.25, fit: 'height' },
    NONE,
  );
  close(here.view.offsetY, 0.25);
  expect(here.zoom).toBe(null);
  expect(here.fit).toBe('height');
});
