import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRecents } from '../../electron/main/services/recents.mjs';
const status = {
  totalPages: 2,
  completedPages: 2,
  partialPages: 0,
  failedPages: 0,
  engine: 'pdf_math_fast',
  language: 'Chinese',
  updatedAt: 1,
};
const view = {
  page: 2,
  offsetX: 0,
  offsetY: 0,
  zoom: 1,
  fit: 'width',
  direction: 'vertical',
  columns: 1,
  sidebar: true,
  showTranslations: true,
};

test('updates a recent view and translation status with one storage operation', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recent-view-status-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storage = join(dir, 'recents.json'),
    document = join(dir, 'document.pdf');
  await writeFile(document, '%PDF fixture');
  const recents = await createRecents(storage),
    [{ id }] = await recents.remember(document);

  await recents.setViewAndTranslationStatus(id, view, status);

  assert.deepEqual(recents.list()[0].view, view);
  assert.deepEqual(recents.list()[0].translationStatus, status);
  const restored = await createRecents(storage);
  assert.deepEqual(restored.list()[0].view, view);
  assert.deepEqual(restored.list()[0].translationStatus, status);
});

test('same content restores cached state across renamed paths and restart, and remains writable', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recent-content-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storage = join(dir, 'recents.json'),
    original = join(dir, 'original.pdf'),
    moved = join(dir, 'moved.pdf');
  const bytes = Buffer.alloc(2 * 1024 * 1024 + 19, 42);
  bytes.write('%PDF fixture');
  await writeFile(original, bytes);
  let recents = await createRecents(storage);
  const [{ id }] = await recents.remember(original);
  const [stored] = JSON.parse(await readFile(storage, 'utf8'));
  assert.equal(stored.contentHash, createHash('sha256').update(bytes).digest('hex'));
  await recents.setView(id, view);
  await recents.setTranslationStatus(id, status);
  await rename(original, moved);
  recents = await createRecents(storage);
  const [entry] = await recents.remember(moved);
  assert.equal(entry.id, id);
  assert.deepEqual(entry.view, view);
  assert.deepEqual(entry.translationStatus, status);
  assert.equal(recents.path(id), moved);
  await recents.setTranslationStatus(id, { ...status, updatedAt: 2 });
  assert.equal((await createRecents(storage)).list()[0].translationStatus.updatedAt, 2);
  bytes[bytes.length - 1]++;
  await writeFile(moved, bytes);
  const [changed] = await recents.remember(moved);
  assert.equal(changed.id, id);
  assert.equal(changed.translationStatus, undefined);
  assert.equal(changed.view, undefined);
});

test('legacy path history is backfilled for identical copies without merging different contents', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recent-legacy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const original = join(dir, 'original.pdf'),
    copy = join(dir, 'copy.pdf'),
    other = join(dir, 'other.pdf'),
    storage = join(dir, 'recents.json');
  await writeFile(original, '%PDF same');
  await writeFile(copy, '%PDF same');
  await writeFile(other, '%PDF different');
  await writeFile(
    storage,
    JSON.stringify([{ id: 'legacy', path: original, view, translationStatus: status }]),
  );
  const recents = await createRecents(storage);
  const [entry] = await recents.remember(copy);
  assert.equal(entry.id, 'legacy');
  assert.deepEqual(entry.translationStatus, status);
  const [different] = await recents.remember(other);
  assert.notEqual(different.id, 'legacy');
  assert.equal(different.translationStatus, undefined);
});

test('a document keeps its own kernel and service across reopening and restart', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'recent-translation-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storage = join(dir, 'recents.json'),
    first = join(dir, 'first.pdf'),
    second = join(dir, 'second.pdf');
  await writeFile(first, '%PDF first');
  await writeFile(second, '%PDF second');
  let recents = await createRecents(storage);
  const [{ id }] = await recents.remember(first);
  const [{ id: otherId }] = await recents.remember(second);
  const choice = { engine: 'pdf_math_precise', service: 'deepl' };
  await recents.setTranslation(id, choice);
  await recents.setTranslation(otherId, { engine: 'pdf_math_fast', service: 'openai' });
  await assert.rejects(recents.setTranslation(id, { engine: 'unknown', service: 'deepl' }));
  await assert.rejects(recents.setTranslation(id, { engine: 'pdf_math_fast', service: '../x' }));
  await assert.rejects(
    recents.setTranslation(id, { engine: 'pdf_math_fast', service: 'deepl', extra: 1 }),
  );
  recents = await createRecents(storage);
  const [entry] = await recents.remember(first);
  assert.equal(entry.id, id);
  assert.deepEqual(entry.translation, choice);
  assert.deepEqual(recents.list().find((e) => e.id === otherId).translation, {
    engine: 'pdf_math_fast',
    service: 'openai',
  });
});
