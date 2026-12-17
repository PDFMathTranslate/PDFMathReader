import { describe, expect, test } from 'nsh/test';
import { magicZoomLayout } from '../src/LibraryView';
import { parseGeneral } from '../src/settings/general';

describe('recents magic zoom', () => {
  const centers = [0, 1, 2, 3, 4, 5, 6].map((index) => 72 + index * 114);

  test('the cover under the pointer grows to 2.4×, far ones stay', () => {
    const layout = magicZoomLayout(centers, 96, centers[3]);
    expect(Math.abs(layout[3].scale - 2.4)).toBeLessThan(1e-6);
    expect(layout[0].scale).toBe(1);
    expect(layout[6].scale).toBe(1);
    expect(layout[2].scale).toBeGreaterThan(1);
    expect(layout[2].scale).toBeLessThan(1.6);
  });

  test('neighbours make room and the point under the pointer stays', () => {
    const layout = magicZoomLayout(centers, 96, centers[3]);
    expect(Math.abs(layout[3].shift - 0)).toBeLessThan(1e-6);
    expect(layout[4].shift).toBeGreaterThan(0);
    expect(layout[2].shift).toBeLessThan(0);
  });
});

describe('general preferences', () => {
  test('unknown values take their defaults', () => {
    const parsed = parseGeneral({
      recentsView: 'shelf',
      cacheLimitMB: 3,
      shortcutBindings: { newTab: 'mod+shift+n', open: 7 },
    });
    expect(parsed.recentsView).toBe('grid');
    expect(parsed.cacheLimitMB).toBeNull();
    expect(parsed.shortcutBindings).toEqual({ newTab: 'mod+shift+n' });
  });
});

test('the recents keep every pinned document and the ten newest unpinned ones', async () => {
  const { library, MAX_UNPINNED, remember, setPinned } = await import('../src/library');
  const info = (id: string) => ({ id, title: id, pages: [{ width: 612, height: 792 }] }) as never;
  await remember(info('pinned'));
  await setPinned('pinned', true);
  for (let index = 0; index < 12; index++) await remember(info(`doc${index}`));
  const ids = library().map((entry) => entry.id);
  expect(MAX_UNPINNED).toBe(10);
  expect(ids[0]).toBe('pinned');
  expect(ids.length).toBe(11);
  expect(ids[1]).toBe('doc11');
  expect(ids).not.toContain('doc1');
});
