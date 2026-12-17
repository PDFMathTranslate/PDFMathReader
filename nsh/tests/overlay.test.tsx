import { describe, expect, open, test } from 'nsh/test';
import type { App } from 'nsh/test';
import { signal } from 'nsh';
import { DEFAULT_PREFERENCES, preferences } from '../src/settings/preferences';
import { glassStyle, presence } from '../src/ui-glass';

/** Glass, menus and exits of the page's overlays, on the annotation harness. */
async function openPage(seed: string, options: { reducedMotion?: boolean; dark?: boolean } = {}) {
  const app = await open('./annotations-harness.tsx', {
    storage: { seed },
    width: 800,
    height: 900,
    platform: 'macos',
    reducedMotion: options.reducedMotion ?? false,
    colorScheme: options.dark ? 'dark' : 'light',
  });
  await app.waitFor('id:text-surface-1');
  await app.wait(300);
  return app;
}

/** Selects the word under the middle of the page with a double press and highlights it. */
async function highlightMiddle(app: App) {
  await app.press('id:text-surface-1');
  await app.press('id:text-surface-1');
  await app.waitFor('id:highlight-toolbar');
  await app.press('id:swatch-1');
  await app.waitUntil(() => app.count('id:highlight') === 1);
  await app.waitFor('id:highlight-toolbar', { state: 'gone' });
}

describe('glass', () => {
  test('the highlight toolbar is a translucent capsule in light and dark', async () => {
    for (const dark of [false, true]) {
      const app = await openPage(`glass-${dark}-${Date.now()}`, { dark });
      await app.drag('id:text-surface-1', { x: 0, y: 16 });
      await app.waitFor('id:highlight-toolbar');
      const style = app.viewStyle('id:highlight-toolbar')!;
      expect(style.backgroundColor).toBe(dark ? '#2d2d30b8' : '#ffffff8a');
      expect(style.cornerRadii?.[0]).toBeGreaterThan(20);
    }
  });

  test('with Liquid Glass off or Reduce transparency on, surfaces are solid', () => {
    expect(glassStyle('palette').glassEffect).toBe('regular');
    for (const change of [{ reduceTransparency: true }, { interfaceStyle: 'default' as const }]) {
      preferences.set({ ...DEFAULT_PREFERENCES, ...change });
      const style = glassStyle('palette');
      expect(style.glassEffect).toBe('none');
      expect(style.backgroundColor).toBe('#f5f5f7');
      expect(glassStyle('popover').backgroundColor).toBe('#f7f7f9');
    }
    preferences.set(DEFAULT_PREFERENCES);
  });
});

describe('the toolbar stays', () => {
  test('3 s after its fade-in, and while the pointer rests on it', async () => {
    const app = await openPage(`stay-${Date.now()}`);
    await app.drag('id:text-surface-1', { x: 0, y: 16 });
    await app.waitFor('id:highlight-toolbar');
    await app.wait(2700);
    expect(app.shows('id:highlight-toolbar')).toBe(true);
    await app.hover('id:highlight-toolbar');
    await app.wait(3600);
    expect(app.shows('id:highlight-toolbar')).toBe(true);
    await app.hover('id:page-1');
    await app.wait(2400);
    expect(app.shows('id:highlight-toolbar')).toBe(true);
    await app.waitFor('id:highlight-toolbar', { state: 'gone', timeout: 3000 });
  });
});

describe('the glass context menu', () => {
  test('a right click on a highlight offers Electron’s highlight menu; the keys choose', async () => {
    const app = await openPage(`menu-${Date.now()}`);
    await highlightMiddle(app);
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    for (const id of [
      'menu-copy',
      'menu-share',
      'menu-search-document',
      'menu-add-to-glossary',
      'menu-search-google',
      'menu-search-scholar',
      'menu-ai-chat',
      'menu-paraphrase',
      'menu-delete',
    ])
      expect(app.shows(`id:${id}`)).toBe(true);
    expect(app.shows('id:menu-edit-comment')).toBe(false);
    expect(app.accessibility('id:menu-copy')?.selected).toBe(true);

    await app.keyboard.press('escape');
    await app.waitFor('id:glass-menu', { state: 'gone' });
    expect(app.count('id:highlight')).toBe(1);

    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    await app.keyboard.press('end');
    expect(app.accessibility('id:menu-delete')?.selected).toBe(true);
    const asked: string[] = [];
    app.onDialog((dialog) => {
      asked.push(dialog.title ?? '');
      return asked.length === 1 ? 'Cancel' : 'Delete';
    });
    await app.keyboard.press('enter');
    await app.waitUntil(() => asked.length === 1);
    await app.wait(300);
    expect(asked[0]).toBe('Delete this highlight?');
    expect(app.count('id:highlight')).toBe(1);
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    await app.press('id:menu-delete');
    await app.waitUntil(() => app.count('id:highlight') === 0);
    expect(asked.length).toBe(2);
    await app.waitFor('id:glass-menu', { state: 'gone' });
  });

  test('a right click on a selection copies it', async () => {
    const app = await openPage(`menu-copy-${Date.now()}`);
    await app.press('id:text-surface-1');
    await app.press('id:text-surface-1');
    await app.waitFor('id:highlight-toolbar');
    const word = app.count('id:selection-rect');
    await app.keyboard.press('escape');
    await app.waitFor('id:highlight-toolbar', { state: 'gone' });
    await app.wait(500);
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    expect(app.shows('id:highlight-toolbar')).toBe(false);
    expect(app.shows('id:menu-delete')).toBe(false);
    expect(app.count('id:selection-rect')).toBe(word);
    for (const id of [
      'menu-select-all',
      'menu-add-to-glossary',
      'menu-search-document',
      'menu-paraphrase',
      'menu-ai-chat',
      'menu-look-up',
      'menu-search-google',
      'menu-search-scholar',
    ])
      expect(app.shows(`id:${id}`)).toBe(true);
    expect(app.shows('id:menu-share')).toBe(false);
    await app.press('id:menu-copy');
    await app.waitFor('id:glass-menu', { state: 'gone' });
    expect((app.clipboard() ?? '').length).toBeGreaterThan(1);
  });

  test('Select All in the selection menu selects the page’s text', async () => {
    const app = await openPage(`menu-select-all-${Date.now()}`);
    await app.press('id:text-surface-1');
    await app.press('id:text-surface-1');
    await app.waitFor('id:highlight-toolbar');
    const word = app.count('id:selection-rect');
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    await app.press('id:menu-select-all');
    await app.waitUntil(() => app.count('id:selection-rect') > word);
  });
});

describe('a right click while the toolbar is open', () => {
  test('on a highlight opens the glass menu', async () => {
    const app = await openPage(`right-highlight-${Date.now()}`);
    await highlightMiddle(app);
    await app.press('id:text-surface-1');
    await app.waitFor('id:highlight-toolbar');
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    expect(app.shows('id:menu-delete')).toBe(true);
    await app.waitFor('id:highlight-toolbar', { state: 'gone' });
  });

  test('on the selection opens the glass menu with Copy', async () => {
    const app = await openPage(`right-selection-${Date.now()}`);
    await app.press('id:text-surface-1');
    await app.press('id:text-surface-1');
    await app.waitFor('id:highlight-toolbar');
    const word = app.count('id:selection-rect');
    await app.rightClick('id:text-surface-1');
    await app.waitFor('id:glass-menu');
    expect(app.count('id:selection-rect')).toBe(word);
    await app.press('id:menu-copy');
    expect((app.clipboard() ?? '').length).toBeGreaterThan(1);
  });
});

describe('exits', () => {
  test('presence keeps the last value while a popup leaves, and takes a new one at once', async () => {
    const source = signal<string | null>('a');
    const shown = presence(source, 60);
    source.set(null);
    await new Promise((done) => setTimeout(done, 10));
    expect(shown.value()).toBe('a');
    expect(shown.closing()).toBe(true);
    await new Promise((done) => setTimeout(done, 150));
    expect(shown.value()).toBe(null);
    expect(shown.closing()).toBe(false);
    source.set('b');
    expect(shown.value()).toBe('b');
    source.set(null);
    source.set('c');
    await new Promise((done) => setTimeout(done, 150));
    expect(shown.value()).toBe('c');
  });

  test('with reduced motion the comment editor goes at once', async () => {
    const app = await openPage(`exit-${Date.now()}`, { reducedMotion: true });
    await app.drag('id:text-surface-1', { x: 0, y: 16 });
    await app.waitFor('id:highlight-toolbar');
    await app.press('id:comment-highlight');
    await app.waitFor('id:comment-editor');
    await app.press('id:comment-close');
    expect(app.count('id:comment-editor')).toBe(0);
  });
});
