import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAnnotationStore } from '../../../electron/main/services/annotations.mjs';
import {
  fromElectronFile,
  load,
  save,
  toElectronFile,
} from '../../src/storage/annotations-file.ts';

const annotation = (id, page, extra = {}) => ({
  id,
  page,
  kind: 'highlight',
  origin: 'source',
  text: id,
  comment: '',
  color: '#FFFF00',
  rects: [{ x: 10, y: 20, width: 30, height: 4 }],
  createdAt: '2026-01-01T00:00:00.000Z',
  modifiedAt: '2026-01-01T00:00:00.000Z',
  ...extra,
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'pmr-annotations-'));
  const path = join(root, 'annotations.json');
  const io = {
    read: () =>
      readFile(path, 'utf8').catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e))),
    write: (text) => writeFile(path, text),
  };
  return { root, path, io };
}

test('Electron annotations and NSH round-trip every shared field', async () => {
  const { root, path, io } = await fixture();
  const electron = await createAnnotationStore(root);
  const items = [
    annotation('h', 1, {
      blockId: 4,
      author: 'a',
      dateUnknown: true,
      sourceRect: { x: 1, y: 2, width: 3, height: 4 },
      unknown: { keep: true },
    }),
    annotation('c', 2, {
      kind: 'comment',
      origin: 'translation',
      translationVersion: { engine: 'pdf_math_fast', language: 'Japanese' },
    }),
  ];
  await electron.save({ key: 'recent-1', annotations: items, nativeRefs: [] });
  const files = await import('node:fs/promises').then((fs) => fs.readdir(root));
  const sidecar = files.find(
    (name) => name.endsWith('.json') && name !== 'annotation-settings.json',
  );
  const raw = JSON.parse(await readFile(join(root, sidecar), 'utf8'));
  raw.annotations[0].unknown = { keep: true };
  await writeFile(join(root, sidecar), JSON.stringify(raw));
  const ns = fromElectronFile(raw);
  assert.equal(ns.annotations[0].page, 0);
  assert.equal(ns.annotations[0].unknown.keep, true);
  const changed = ns.annotations.map((item) =>
    item.id === 'h' ? { ...item, comment: 'changed' } : item,
  );
  await save(
    {
      read: () => readFile(join(root, sidecar), 'utf8'),
      write: (text) => writeFile(join(root, sidecar), text),
    },
    'recent-1',
    changed,
  );
  const now = await electron.load('recent-1');
  assert.equal(now.find((item) => item.id === 'h').comment, 'changed');
  assert.deepEqual(
    now.find((item) => item.id === 'c'),
    items[1],
  );
  await writeFile(path, '{bad');
  await assert.rejects(() => load(io));
});

test('coordinate conversion handles crop and rotation', async () => {
  const { viewportToPDF } = await import('../../src/storage/annotations-file.ts');
  assert.deepEqual(
    viewportToPDF(
      { x: 10, y: 20, width: 30, height: 4 },
      { x: 5, y: 7, width: 200, height: 100 },
      90,
    ),
    { x: 25, y: 17, width: 4, height: 30 },
  );
});
