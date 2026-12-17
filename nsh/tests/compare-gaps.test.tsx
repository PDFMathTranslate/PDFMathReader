import { expect, open, test } from 'nsh/test';

test('Optimize Paragraph Gaps shortens a page to its text and back', async () => {
  const app = await open('./gaps-harness.tsx', { width: 1000, height: 860, platform: 'macos' });
  await app.waitUntil(() => app.texts().some((text) => text.endsWith('open')), { timeout: 20000 });
  await app.waitFor('id:page-1', { timeout: 20000 });
  const whole = app.layout('id:page-1')!;
  expect(whole.height / whole.width).toBeGreaterThan(1.25);
  await app.press('toggle-gaps');
  await app.waitUntil(() => app.layout('id:page-1')!.height < whole.height * 0.5, {
    timeout: 20000,
  });
  const short = app.layout('id:page-1')!;
  expect(short.width).toBe(whole.width);
  const second = app.layout('id:page-2');
  if (second) expect(second.y).toBeLessThan(whole.y + whole.height);
  await app.press('toggle-gaps');
  await app.waitUntil(() => Math.abs(app.layout('id:page-1')!.height - whole.height) < 1);
});

test('with gaps optimized, a drag selects the line under it and its highlight lies there', async () => {
  const app = await open('./gaps-harness.tsx', { width: 1000, height: 860, platform: 'macos' });
  await app.waitUntil(() => app.texts().some((text) => text.endsWith('open')), { timeout: 20000 });
  await app.waitFor('id:text-surface-1', { timeout: 20000 });
  const whole = app.layout('id:page-1')!;
  await app.press('toggle-gaps');
  await app.waitUntil(() => app.layout('id:page-1')!.height < whole.height * 0.5, {
    timeout: 20000,
  });
  await app.wait(300);
  const surface = app.layout('id:text-surface-1')!;
  /** The drag begins right of a line's text (mid page), so the selection's first rect is the
   * line the drag ends on; unmapped, it would sit a whole top cut (about 37 px) away. */
  const endY = surface.y + surface.height / 2 + 16;
  await app.drag('id:text-surface-1', { x: 0, y: 16 });
  await app.waitFor('id:highlight-toolbar');
  await app.keyboard.press('mod+c');
  const copied = app.clipboard() ?? '';
  expect(copied).toContain('Page 1 line');
  const lines = [...copied.matchAll(/line (\d)/g)].map((match) => Number(match[1]));
  expect(lines.length).toBeGreaterThan(0);
  const rects = app.layoutTree();
  const found: { y: number; height: number }[] = [];
  const walk = (node: {
    testID?: string;
    frame: { y: number; height: number };
    children?: unknown[];
  }) => {
    if (node.testID === 'selection-rect') found.push(node.frame);
    for (const child of (node.children ?? []) as (typeof node)[]) walk(child);
  };
  for (const root of (Array.isArray(rects) ? rects : [rects]) as never[]) walk(root);
  expect(found.length).toBeGreaterThan(0);
  const first = found.sort((a, b) => a.y - b.y)[0];
  expect(Math.abs(first.y + first.height / 2 - endY)).toBeLessThan(first.height / 2);
  await app.press('id:swatch-2');
  await app.waitUntil(() => app.count('id:highlight') > 0);
  const marks: { y: number; height: number }[] = [];
  const collect = (node: {
    testID?: string;
    frame: { y: number; height: number };
    children?: unknown[];
  }) => {
    if (node.testID === 'highlight') marks.push(node.frame);
    for (const child of (node.children ?? []) as (typeof node)[]) collect(child);
  };
  const tree = app.layoutTree();
  for (const root of (Array.isArray(tree) ? tree : [tree]) as never[]) collect(root);
  expect(Math.abs(Math.min(...marks.map((mark) => mark.y)) - first.y)).toBeLessThan(4);
});

/** The `highlight` frames on screen, top first. */
function highlights(app: Awaited<ReturnType<typeof open>>) {
  const marks: { y: number; height: number }[] = [];
  const collect = (node: {
    testID?: string;
    frame: { y: number; height: number };
    children?: unknown[];
  }) => {
    if (node.testID === 'highlight') marks.push(node.frame);
    for (const child of (node.children ?? []) as (typeof node)[]) collect(child);
  };
  const tree = app.layoutTree();
  for (const root of (Array.isArray(tree) ? tree : [tree]) as never[]) collect(root);
  return marks.sort((a, b) => a.y - b.y);
}

/** Waits until `pages` (from 1) are cut and stay where they are: pages are scanned one by one, and
 * each scan moves the pages below it. */
async function settled(app: Awaited<ReturnType<typeof open>>, pages: number[], whole: number) {
  let last = '';
  let since = Date.now();
  await app.waitUntil(
    () => {
      const frames = pages.map((page) => app.layout(`id:page-${page}`));
      const now = JSON.stringify(frames);
      if (now !== last || frames.some((frame) => !frame || frame.height > whole * 0.5)) {
        last = now;
        since = Date.now();
      }
      return Date.now() - since > 400;
    },
    { timeout: 20000 },
  );
}

test('turning gaps off keeps the text at the top of the view where it was', async () => {
  const app = await open('./gaps-harness.tsx', {
    width: 1000,
    height: 860,
    platform: 'macos',
    storage: { pages: '12' },
  });
  await app.waitUntil(() => app.texts().some((text) => text.endsWith('open')), { timeout: 20000 });
  await app.waitFor('id:page-1', { timeout: 20000 });
  const whole = app.layout('id:page-1')!;
  await app.press('toggle-gaps');
  await settled(app, [1, 2, 3], whole.height);
  const first = app.layout('id:page-1')!;
  const third = app.layout('id:page-3')!;
  await app.wheel('id:pages', { y: third.y - first.y + 40 });
  await app.wait(300);
  const scrolled = app.layout('id:page-3')!;
  expect(scrolled.y).toBeLessThan(third.y - 100);
  await app.drag('id:text-surface-3', { x: 0, y: 16 });
  await app.waitFor('id:highlight-toolbar');
  await app.press('id:swatch-2');
  await app.waitUntil(() => highlights(app).length > 0);
  const before = highlights(app)[0].y;
  await app.press('toggle-gaps');
  await app.waitUntil(() => (app.layout('id:page-3')?.height ?? 0) > whole.height * 0.9, {
    timeout: 20000,
  });
  await app.wait(300);
  const after = highlights(app)[0]?.y ?? Number.NaN;
  expect(Math.abs(after - before)).toBeLessThan(6);
});

test('turning gaps on keeps the text under the toolbar as pages are cut one by one', async () => {
  const app = await open('./gaps-harness.tsx', {
    width: 1000,
    height: 860,
    platform: 'macos',
    storage: { pages: '12' },
  });
  await app.waitUntil(() => app.texts().some((text) => text.endsWith('open')), { timeout: 20000 });
  await app.waitFor('id:page-2', { timeout: 20000 });
  const whole = app.layout('id:page-1')!;
  const step = app.layout('id:page-2')!.y - whole.y;
  /** The middle of the five lines, 97 of the page's 792 points down, goes to `line`. */
  const line = whole.y;
  const middle = (97 / 792) * whole.height;
  await app.wheel('id:pages', { y: 4 * step + middle });
  await app.waitUntil(() => Math.abs((app.layout('id:page-5')?.y ?? 0) + middle - line) < 1, {
    timeout: 20000,
  });
  await app.press('toggle-gaps');
  await settled(app, [5, 6], whole.height);
  const fifth = app.layout('id:page-5')!;
  expect(Math.abs(fifth.y + fifth.height / 2 - line)).toBeLessThan(8);
});
