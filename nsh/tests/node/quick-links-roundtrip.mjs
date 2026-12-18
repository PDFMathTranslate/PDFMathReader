import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createQuickLinkStore } from '../../../electron/main/services/quick-links.mjs';
import { mergeQuickLinks, parseQuickLinksFile } from '../../src/storage/quick-links-file.ts';

const link = (id, x = 1) => ({
  id,
  origin: { page: 1, box: { x, y: 2, width: 3, height: 4 } },
  result: { page: 2, box: { x: 5, y: 6, width: 7, height: 8 } },
});

test('a change made here keeps what Electron changed meanwhile', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pmr-links-'));
  const electron = createQuickLinkStore(root);
  await electron.save('recent-1', [link('a'), { ...link('b'), extra: 1 }, link('c')]);
  const path = join(root, (await readdir(root))[0]);
  const before = [link('a'), link('b'), link('c')];
  await electron.save('recent-1', [
    { ...link('a'), extra: 1 },
    { ...link('b'), extra: 1 },
    link('d'),
  ]);
  const file = parseQuickLinksFile(await readFile(path, 'utf8'));
  const after = [link('a', 9), link('c'), link('e')];
  await writeFile(path, JSON.stringify(mergeQuickLinks(file, before, after)));
  assert.deepEqual(await electron.load('recent-1'), [
    { ...link('a', 9), extra: 1 },
    link('d'),
    link('e'),
  ]);
});

test('a damaged file is refused and a missing one is empty', () => {
  assert.deepEqual(parseQuickLinksFile(null), []);
  for (const text of ['{bad', '{}', '[{}]', '[null]'])
    assert.throws(() => parseQuickLinksFile(text));
});
