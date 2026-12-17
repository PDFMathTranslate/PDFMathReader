import { describe, expect, open, test } from 'nsh/test';
import type { App } from 'nsh/test';
import { countMatches, mergePage } from '../src/search/state';

describe('matching translations', () => {
  test('fuzzy ignores case, width and spaces; several words meet once', () => {
    expect(countMatches('合成控制法 and Synthetic  Control', 'syntheticcontrol', 'fuzzy')).toBe(1);
    expect(countMatches('ＡＢ ab Ab', 'ab', 'fuzzy')).toBe(3);
    expect(countMatches('control units and treated units', 'units treated', 'fuzzy')).toBe(1);
    expect(countMatches('control units', 'units treated', 'fuzzy')).toBe(0);
  });

  test('exact escapes the query, regex reads it, a bad pattern finds nothing', () => {
    expect(countMatches('a.b axb A.B', 'a.b', 'exact')).toBe(2);
    expect(countMatches('a.b axb', 'a.b', 'regex')).toBe(2);
    expect(countMatches('12 and 345', '\\d+', 'regex')).toBe(2);
    expect(countMatches('anything', '(', 'regex')).toBe(0);
  });

  test('original text under a translation gives way to the translation', () => {
    const cover = { x: 0, y: 100, w: 200, h: 40, translation: '控制组 control 和 control' };
    const hits = mergePage(
      2,
      [
        [{ x: 10, y: 10, w: 30, h: 12 }],
        [{ x: 10, y: 110, w: 30, h: 12 }],
        [{ x: 10, y: 300, w: 30, h: 12 }],
      ],
      [cover],
      'control',
      'fuzzy',
    );
    expect(hits.map((hit) => [hit.rects[0].y, hit.translated])).toEqual([
      [10, false],
      [100, true],
      [100, true],
      [300, false],
    ]);
    expect(hits.every((hit) => hit.page === 2)).toBe(true);
  });
});

async function openHarness(): Promise<App> {
  const app = await open('./search-harness.tsx', { width: 760, height: 660, platform: 'macos' });
  await app.waitFor('id:search-field', { timeout: 20000 });
  return app;
}

async function showsCount(app: App, text: string) {
  await app.waitUntil(() => app.texts().includes(text), { timeout: 10000 });
}

describe('the search bar', () => {
  test('finds matches on every page and steps through them', async () => {
    const app = await openHarness();
    expect(app.shows('text:Search original')).toBe(true);
    await app.type('id:search-field', 'unit');
    await showsCount(app, 'Found on 2 pages');
    expect(app.count('id:search-match')).toBe(0);
    expect(app.count('id:search-current')).toBe(1);
    const at = () => {
      const box = app.layout('id:search-current');
      return box ? `${Math.round(box.x)},${Math.round(box.y)}` : '';
    };
    const first = at();

    await app.press('id:search-next');
    await app.waitUntil(() => at() !== '' && at() !== first);
    await app.keyboard.press('shift+enter');
    await app.waitUntil(() => at() === first);
    await app.keyboard.press('shift+enter');
    await app.waitUntil(() => at() !== '' && at() !== first);
    const current = app.layout('id:search-current');
    const second = app.layout('id:page-2');
    expect(current!.x).toBeGreaterThan(second!.x);
    await app.type('id:search-field', '\n');
    await app.waitUntil(() => at() === first);
    expect(app.texts()).toContain('Found on 2 pages');
  });

  test('exact mode joins a hyphenated line end, regex reports bad patterns', async () => {
    const app = await openHarness();
    await app.press('id:search-mode-exact');
    await app.type('id:search-field', 'combination');
    await showsCount(app, 'Found on 1 pages');
    expect(app.count('id:search-current')).toBe(2);

    await app.press('id:search-clear');
    await app.press('id:search-mode-regex');
    await app.type('id:search-field', 'plac\\w+');
    await showsCount(app, 'Found on 1 pages');
    await app.type('id:search-field', '(');
    await showsCount(app, 'Invalid regular expression');

    await app.press('id:search-clear');
    await app.press('id:search-mode-fuzzy');
    await app.type('id:search-field', 'weighted treated');
    await showsCount(app, 'Found on 1 pages');
    await app.type('id:search-field', 'zzz');
    await showsCount(app, 'No matches');
  });

  test('Escape closes the bar and clears the highlights', async () => {
    const app = await openHarness();
    await app.type('id:search-field', 'control');
    await app.waitUntil(() => app.count('id:search-current') === 1, { timeout: 10000 });
    await app.keyboard.press('escape');
    await app.waitUntil(() => !app.shows('id:search-bar'));
    expect(app.count('id:search-match') + app.count('id:search-current')).toBe(0);
  });
});
