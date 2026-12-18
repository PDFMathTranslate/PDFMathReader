/** The backend's shared annotations against Electron's own store, on copies of a small PDF.
 * Run with `node --test nsh/tests/node/shared-annotations.mjs`. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PDFDocument, PDFName } from 'pdf-lib';
import { createAnnotationStore } from '../../../electron/main/services/annotations.mjs';
import { createSharedAnnotations } from '../../backend/shared-annotations.mjs';
import { fromElectron, mergeOwn, toElectron } from '../../src/storage/annotations-file.ts';

const ID = '11111111-2222-4333-8444-555555555555';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function pdf(pages) {
  const document = await PDFDocument.create();
  for (let index = 0; index < pages; index += 1) document.addPage([300, 400]);
  return Buffer.from(await document.save({ useObjectStreams: false }));
}

const note = (id, page, extra = {}) => ({
  id,
  page,
  kind: 'highlight',
  origin: 'source',
  text: `text ${id}`,
  comment: '',
  color: '#FFFF00',
  rects: [{ x: 20, y: 30, width: 100, height: 12 }],
  createdAt: '2026-12-01T00:00:00.000Z',
  modifiedAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

async function place() {
  const root = await mkdtemp(join(tmpdir(), 'pmr-shared-'));
  const path = join(root, 'paper.pdf');
  await writeFile(path, await pdf(3), { mode: 0o640 });
  await writeFile(
    join(root, 'recent-documents.json'),
    JSON.stringify([{ id: ID, path, pinned: false }]),
  );
  const electron = () => createAnnotationStore(join(root, 'annotations'));
  return { root, path, electron, shared: createSharedAnnotations({ root }) };
}

/** The ids of the annotations embedded on each page of the PDF at `path`. */
async function embedded(path) {
  const document = await PDFDocument.load(await readFile(path));
  return document.getPages().map((page) => {
    const annots = page.node.Annots();
    if (!annots) return [];
    return Array.from({ length: annots.size() }, (_, index) =>
      annots.lookup(index).lookup(PDFName.of('NM')).decodeText().replace('PDFMathReader:', ''),
    );
  });
}

test('a highlight of this app is on its page in the file and in Electron’s store', async () => {
  const { path, electron, shared } = await place();
  const result = await shared.save({ recentId: ID, upsert: [toElectron(note('a', 1))] });
  assert.deepEqual(await embedded(path), [[], ['a'], []]);
  assert.equal(result.hash, sha(await readFile(path)));
  assert.equal(result.warning, undefined);
  assert.equal((await stat(path)).mode & 0o777, 0o640);
  const [loaded] = await (await electron()).load(ID);
  assert.equal(loaded.page, 2);
  assert.deepEqual(fromElectron(loaded), note('a', 1));
});

test('both apps’ annotations stay, once each, and a deletion holds in either direction', async () => {
  const { path, electron, shared } = await place();
  const translated = note('e', 1, {
    origin: 'translation',
    blockId: 4,
    translationVersion: { engine: 'pdf_math_fast', language: 'Japanese' },
  });
  await (await electron()).save({ key: ID, annotations: [note('b', 1), translated] }, path);
  await shared.save({ recentId: ID, upsert: [toElectron(note('a', 1))] });
  await shared.save({ recentId: ID, upsert: [toElectron(note('a', 1, { color: '#00FF00' }))] });
  assert.deepEqual(await embedded(path), [['b', 'e'], ['a'], []]);
  const { annotations } = await shared.save({ recentId: ID, remove: ['b'] });
  assert.deepEqual(
    annotations.map((item) => item.id),
    ['e', 'a'],
  );
  assert.deepEqual(annotations[0], translated);
  assert.deepEqual(toElectron(fromElectron(annotations[0])), translated);
  const store = await electron();
  await store.save({ key: ID, annotations: [annotations[0]] }, path);
  await shared.save({ recentId: ID, upsert: [toElectron(note('c', 2))] });
  assert.deepEqual(await embedded(path), [['e'], [], ['c']]);
  assert.deepEqual(mergeOwn([{ id: 'e' }], [{ id: 'a' }, { id: 'new' }], [], new Set(['a'])), [
    { id: 'e' },
    { id: 'new' },
  ]);
});

test('two changes at once are both kept, and Electron’s colour counts go on', async () => {
  const { root, electron, shared } = await place();
  await (await electron()).save({ key: ID, annotations: [note('x', 1, { color: '#82DDFF' })] }, {});
  await Promise.all([
    shared.save({ recentId: ID, upsert: [toElectron(note('a', 0))] }),
    shared.save({ recentId: ID, upsert: [toElectron(note('b', 0))] }),
  ]);
  assert.equal((await (await electron()).load(ID)).length, 3);
  const settings = JSON.parse(
    await readFile(join(root, 'annotations', 'annotation-settings.json'), 'utf8'),
  );
  assert.deepEqual(settings.counts, { '#82DDFF': 1, '#FFFF00': 2 });
});

test('a file that cannot be rewritten stays as it is; the annotation is kept', async () => {
  const { root, path, electron, shared } = await place();
  const original = await readFile(path);
  const missing = await shared.save({ recentId: ID, upsert: [toElectron(note('far', 9))] });
  assert.match(missing.warning ?? '', /missing PDF page/);
  assert.deepEqual(await readFile(path), original);
  await shared.save({ recentId: ID, remove: ['far'] });
  await writeFile(path, 'not a PDF');
  const damaged = await shared.save({ recentId: ID, upsert: [toElectron(note('a', 0))] });
  assert.ok(damaged.warning);
  assert.equal(await readFile(path, 'utf8'), 'not a PDF');
  await rm(path);
  const gone = await shared.save({ recentId: ID, upsert: [toElectron(note('b', 0))] });
  assert.ok(gone.warning);
  assert.equal(gone.hash, null);
  assert.equal((await (await electron()).load(ID)).length, 2);
  await assert.rejects(shared.save({ recentId: 'other', upsert: [] }), /history/);
  assert.ok(root);
});

test('a read-only folder keeps the document as it is', async () => {
  const { root, shared } = await place();
  const folder = await mkdtemp(join(tmpdir(), 'pmr-locked-'));
  const path = join(folder, 'paper.pdf');
  const original = await pdf(1);
  await writeFile(path, original);
  await writeFile(
    join(root, 'recent-documents.json'),
    JSON.stringify([{ id: ID, path, pinned: false }]),
  );
  await chmod(folder, 0o500);
  try {
    const result = await shared.save({ recentId: ID, upsert: [toElectron(note('a', 0))] });
    assert.ok(result.warning);
    assert.equal(result.annotations.length, 1);
    assert.deepEqual(await readFile(path), original);
    await assert.rejects(shared.replace({ recentId: ID, file: path, annotations: [] }));
    assert.deepEqual(await readFile(path), original);
  } finally {
    await chmod(folder, 0o700);
  }
});

test('a damaged sidecar is left alone', async () => {
  const { path, electron, shared } = await place();
  const sidecar = (await electron()).metadataPath(ID);
  await writeFile(sidecar, '{"version":1,');
  const original = await readFile(path);
  await assert.rejects(
    shared.save({ recentId: ID, upsert: [toElectron(note('a', 0))] }),
    /damaged/,
  );
  assert.equal(await readFile(sidecar, 'utf8'), '{"version":1,');
  assert.deepEqual(await readFile(path), original);
});

test('a page edit replaces the file and its annotations', async () => {
  const { root, path, electron, shared } = await place();
  await shared.save({ recentId: ID, upsert: [toElectron(note('a', 1))] });
  const edited = join(root, 'edited.pdf');
  await writeFile(edited, await pdf(2));
  const result = await shared.replace({
    recentId: ID,
    file: edited,
    annotations: [toElectron(note('a', 0))],
  });
  assert.deepEqual(await embedded(path), [['a'], []]);
  assert.equal(result.hash, sha(await readFile(path)));
  assert.equal((await (await electron()).load(ID))[0].page, 1);
});
