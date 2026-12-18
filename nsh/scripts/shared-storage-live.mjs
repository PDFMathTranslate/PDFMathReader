// Both apps on one data directory, for real: Electron's own stores write it, the NSH app opens it
// (`tests/shared-storage-gui.test.tsx`), and Electron's stores read back what it changed. Run in
// the test VM: `nsh/scripts/vm.sh 'node scripts/shared-storage-live.mjs # --target'`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { createAnnotationStore } from '../../electron/main/services/annotations.mjs';
import { createReaderPreferences } from '../../electron/main/services/preferences.mjs';
import { createQuickLinkStore } from '../../electron/main/services/quick-links.mjs';
import { createRecents } from '../../electron/main/services/recents.mjs';

const root = await mkdtemp(join(tmpdir(), 'pmr-both-'));
const paper = join(root, 'paper.pdf');
const document = await PDFDocument.create();
for (let page = 0; page < 3; page += 1) document.addPage([300, 400]).drawText(`Page ${page + 1}`);
await writeFile(paper, await document.save({ useObjectStreams: false }));

const id = '11111111-2222-4333-8444-555555555555';
const view = {
  page: 2,
  offsetX: 0,
  offsetY: 0,
  zoom: 1,
  fit: 'width',
  direction: 'vertical',
  columns: 1,
  sidebar: true,
  showTranslations: false,
};
await writeFile(
  join(root, 'recent-documents.json'),
  JSON.stringify([{ id, path: paper, pinned: true, lastOpened: '2026-12-01T00:00:00.000Z', view }]),
);
const note = (name, page) => ({
  id: name,
  page,
  kind: 'highlight',
  origin: 'source',
  text: name,
  comment: '',
  color: '#FFFF00',
  rects: [{ x: 20, y: 30, width: 100, height: 12 }],
  createdAt: '2026-12-01T00:00:00.000Z',
});
const box = { x: 1, y: 2, width: 3, height: 4 };
const annotations = () => createAnnotationStore(join(root, 'annotations'));
await (
  await annotations()
).save(
  { key: id, annotations: [note('electron-a', 1), note('electron-b', 3)], nativeRefs: [] },
  { path: paper, reliable: true },
);
const links = createQuickLinkStore(join(root, 'quick-links'));
await links.save(id, [{ id: 'link-a', origin: { page: 1, box }, result: { page: 3, box } }]);
const preferencesPath = join(root, 'reader-preferences.json');
await (
  await createReaderPreferences(preferencesPath)
).save({ language: 'Korean', shortcutBindings: { 'new-tab': 'Command+Shift+Y' } });
const before = (await createReaderPreferences(preferencesPath)).load();

const run = spawnSync('nsh', ['test', 'tests/shared-storage-gui.test.tsx', '--target', 'macos'], {
  env: { ...process.env, PMR_USER_DATA: root },
  encoding: 'utf8',
});
const line = /OUTCOME (\{.*\})/.exec(run.stdout + run.stderr)?.[1];
if (!line) throw Error(run.stdout + run.stderr);
const outcome = JSON.parse(line);
console.log(JSON.stringify(outcome, null, 1));
assert.deepEqual(outcome.found, {
  listed: true,
  pinned: true,
  pages: 3,
  page: 1,
  newTab: 'mod+shift+y',
  language: 'Korean',
  annotations: [
    ['electron-a', 0],
    ['electron-b', 2],
  ],
  quickLinks: [['link-a', 0]],
});

const [recent] = JSON.parse(await readFile(join(root, 'recent-documents.json'), 'utf8'));
assert.equal(recent.id, id);
assert.equal(recent.pinned, false);
assert.equal(recent.view.page, 1);
await createRecents(join(root, 'recent-documents.json'));
const sidecar = JSON.parse(await readFile((await annotations()).metadataPath(id), 'utf8'));
assert.deepEqual(
  sidecar.annotations.map((item) => [item.id, item.page]),
  [
    ['electron-a', 1],
    [outcome.added, 2],
  ],
);
const file = await PDFDocument.load(await readFile(paper));
assert.deepEqual(
  file.getPages().map((page) => page.node.Annots()?.size() ?? 0),
  [1, 1, 0],
);
assert.deepEqual(
  (await links.load(id)).map((link) => [link.id, link.origin.page, link.result.page]),
  [
    ['link-a', 1, 3],
    ['nsh-link', 1, 3],
  ],
);
assert.deepEqual((await createReaderPreferences(preferencesPath)).load(), {
  ...before,
  language: 'Japanese',
  shortcutBindings: { 'new-tab': 'Command+Shift+Y', search: 'Command+Shift+F' },
});
console.log('shared storage: both apps agree');
