import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import { createRecents as createElectronRecents } from '../../../electron/main/services/recents.mjs';

const dir = await mkdtemp(join(tmpdir(), 'pmr-recents-'));
const path = join(dir, 'recent-documents.json');
const bundle = join(dir, 'recents.mjs');
buildSync({
  absWorkingDir: join(import.meta.dirname, '../..'),
  entryPoints: ['src/storage/recents.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: bundle,
});
const { createRecents } = await import(bundle);
const sessionBundle = join(dir, 'document-session.mjs');
buildSync({
  absWorkingDir: join(import.meta.dirname, '../..'),
  entryPoints: ['src/storage/document-session.ts'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: sessionBundle,
});
const { createDocumentSession } = await import(sessionBundle);
const access = {
  read: async () =>
    readFile(path, 'utf8').catch((error) =>
      error.code === 'ENOENT' ? null : Promise.reject(error),
    ),
  write: (text) => writeFile(path, text),
  modified: async () => 0,
};
const view = (page) => ({
  page,
  offsetX: 0.1,
  offsetY: -0.2,
  zoom: 1,
  fit: 'width',
  direction: 'vertical',
  columns: 1,
  sidebar: true,
  showTranslations: false,
});
const status = {
  totalPages: 3,
  completedPages: 2,
  partialPages: 1,
  failedPages: 0,
  engine: 'pdf_inspector',
  language: 'zh',
  updatedAt: 1,
};
const choice = { engine: 'pdf_inspector', service: 'openai' };

try {
  const electron = await createElectronRecents(path);
  for (let index = 0; index < 12; index++) {
    await electron.remember(`/tmp/doc-${index}.pdf`);
    const id = electron.list().find((entry) => entry.name === `doc-${index}.pdf`).id;
    await electron.setView(id, view(index + 1));
    await electron.setTranslationStatus(id, status);
    await electron.setTranslation(id, choice);
    if (index < 2) await electron.setPinned(id, true);
  }
  const before = electron.list();
  const nsh = createRecents(access);
  await nsh.setView(before[0].id, view(9));
  const after = await (await createElectronRecents(path)).list();
  assert.deepEqual(after.slice(1), before.slice(1));
  assert.equal(after[0].view.page, 9);

  await nsh.remember('/tmp/new-location.pdf', 'a'.repeat(64));
  const first = (await nsh.list()).find((entry) => entry.path === '/tmp/new-location.pdf');
  await nsh.remember('/tmp/new-location-2.pdf', 'a'.repeat(64));
  const moved = (await nsh.list()).find((entry) => entry.path === '/tmp/new-location-2.pdf');
  assert.equal(moved.id, first.id);
  await nsh.remember('/tmp/new-location-2.pdf', 'b'.repeat(64));
  const changed = (await nsh.list()).find((entry) => entry.id === first.id);
  assert.equal(changed.view, undefined);

  const unknown = { ...changed, extra: { keep: true }, view: view(2) };
  await writeFile(path, JSON.stringify([unknown]));
  await nsh.setView(unknown.id, view(3));
  assert.deepEqual((await nsh.list())[0].extra, { keep: true });
  const corrupt = '{not json';
  await writeFile(path, corrupt);
  await assert.rejects(() => nsh.setPinned(unknown.id, true));
  assert.equal(await readFile(path, 'utf8'), corrupt);
  const sessionPath = join(dir, 'document-session.json');
  const sessionAccess = {
    read: async () =>
      readFile(sessionPath, 'utf8').catch((error) =>
        error.code === 'ENOENT' ? null : Promise.reject(error),
      ),
    write: (text) => writeFile(sessionPath, text),
  };
  const ns = createDocumentSession(sessionAccess);
  const sessionEntry = { path: '/tmp/session.pdf', view: view(4) };
  await ns.open('session', sessionEntry);
  await ns.update('/tmp/session.pdf', view(5));
  const electronSession = await import('../../../electron/main/services/document-session.mjs');
  const es = await electronSession.createDocumentSession(sessionPath);
  assert.deepEqual(es.restore(), [{ path: '/tmp/session.pdf', view: view(5) }]);
  console.log('recents round trips: 7 passed; document-session round trip: 1 passed');
} finally {
  await rm(dir, { recursive: true, force: true });
}
