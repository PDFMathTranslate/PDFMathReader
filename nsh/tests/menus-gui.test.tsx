import { describe, expect, open, test } from 'nsh/test';

/** The page's context menus as drawn on macOS, for `.shots/parity-menus.md`. */
async function openPage(seed: string) {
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

describe('page context menus on screen', () => {
  test('the highlight menu and the selected-text menu', async () => {
    const app = await openPage(`menus-gui-${Date.now()}`);
    await app.press('id:text-surface-1');
    await app.press('id:text-surface-1');
    await app.waitFor('id:highlight-toolbar');
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    expect(app.shows('id:menu-look-up')).toBe(true);
    await app.wait(400);
    await app.screenshot('.shots/menus-selection.png');
    await app.keyboard.press('escape');
    await app.waitFor('id:glass-menu', { state: 'gone' });
    await app.press('id:text-surface-1');
    await app.press('id:text-surface-1');
    await app.waitFor('id:highlight-toolbar');
    await app.press('id:swatch-1');
    await app.waitUntil(() => app.count('id:highlight') === 1);
    await app.waitFor('id:highlight-toolbar', { state: 'gone' });
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    expect(app.shows('id:menu-share')).toBe(true);
    await app.wait(400);
    await app.screenshot('.shots/menus-highlight.png');
  });
});
