import { expect, open, test } from 'nsh/test';

/** Draws the annotation gestures on the real platform; run with `--target macos`. */
test('a commented highlight, its toolbar and a drag spring back on screen', async () => {
  const app = await open('./annotations-harness.tsx', {
    storage: { seed: `gui-${Date.now()}` },
    width: 800,
    height: 900,
    platform: 'macos',
  });
  await app.waitFor('id:text-surface-1');
  await app.wait(500);
  await app.drag('id:text-surface-1', { x: 0, y: 16 });
  await app.waitFor('id:highlight-toolbar');
  await app.press('id:swatch-2');
  await app.waitUntil(() => app.count('id:highlight') === 2);
  await app.press('id:text-surface-1', { position: { x: 350, y: 400 } });
  await app.waitFor('id:comment-highlight');
  await app.press('id:comment-highlight');
  await app.waitFor('id:comment-editor');
  await app.type('id:comment-input', 'Compare the weights with the pre-period fit.');
  await app.press('id:comment-save');
  await app.waitFor('id:comment-marker');
  await app.press('id:comment-marker');
  await app.waitFor('id:toolbar-comment');
  await app.wait(400);
  await app.screenshot('.shots/annotation-toolbar-comment.png');
  await app.drag('id:text-surface-1', { x: 30, y: 0 });
  await app.wait(1200);
  await app.screenshot('.shots/annotation-sprung-back.png');
  expect(app.count('id:highlight')).toBe(2);
});
