/** Both apps on one `reader-preferences.json`: Electron's own service and this app's module take
 * turns on a temporary file. Run with `node tests/node/preferences-roundtrip.mjs`. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createReaderPreferences } from '../../../electron/main/services/preferences.mjs';
import {
  applyChanges,
  createPreferenceFile,
  moveInto,
  OTHER_KEYS,
  overlay,
  PLAIN_KEYS,
} from '../../src/storage/preferences-file.ts';

const FONT_KEYS = ['original', 'translated'].flatMap((side) =>
  ['', 'Cjk'].flatMap((script) =>
    ['Sans', 'Serif', 'Mono'].map((face) => `${side}${script}${face}Font`),
  ),
);

/** Every setting away from its default. */
const CHANGED = {
  engine: 'pdf_math_precise',
  direction: 'horizontal',
  columns: 2,
  fit: 'manual',
  zoom: 1.5,
  translationMode: 'full',
  autoCheckUpdates: false,
  cacheLimitMB: 2048,
  documentOpenMode: 'original',
  interactionMode: 'comparison',
  restoreDocuments: false,
  windowMode: 'tabs',
  epubEnabled: false,
  ultraFastFont: 'Georgia',
  ...Object.fromEntries(FONT_KEYS.map((key) => [key, `Font ${key}`])),
  recentDocumentFonts: ['Georgia', 'Menlo'],
  translationErrorDismissals: ['document-1'],
  bionicReading: 'root',
  bionicFixedLength: 5,
  interfaceStyle: 'liquid-glass',
  appearance: 'dark',
  accentColor: '#af52de',
  appIcon: 'warm',
  language: 'Japanese',
  sourceLanguage: 'German',
  concurrency: 7,
  pageConcurrency: 5,
  jevApiToken: 'synthetic-token',
  remoteKernelUrl: 'http://127.0.0.1:8890',
  remoteKernelService: 'bing',
  defaultPageCropX: 0.1,
  defaultPageCropY: 0.2,
  kernelAdvancedOptions: { pdf_math_fast: { threads: 4 } },
  customTranslationServices: [
    { id: 'custom-aaaaaaaaaaaa', name: 'Local', base_url: 'http://127.0.0.1:1/v1', model: 'm' },
  ],
  uiLanguage: 'zh-CN',
  translationServices: {
    pdf_inspector: {
      id: 'custom-aaaaaaaaaaaa',
      values: {},
      profiles: { 'chatgpt-subscription': { values: { model: 'gpt-x' } } },
    },
    pdf_math_fast: {
      id: 'azure-openai',
      values: { base_url: 'https://azure.example' },
      profiles: {
        'azure-openai': { values: { base_url: 'https://azure.example' } },
        openai: { values: { base_url: 'https://api.example/v1', model: 'gpt-y' } },
      },
    },
    pdf_math_precise: { id: 'openai', values: { openai_model: 'gpt-z' }, profiles: {} },
  },
  translationServiceHistory: { pdf_math_fast: { openai: { status: 'success', updatedAt: 5 } } },
  glossaries: [{ id: 'g1', name: 'Terms', enabled: true, entries: [{ source: 'a', target: 'b' }] }],
  shortcutBindings: {
    'force-retranslate': 'Command+Shift+R',
    'layout:vertical': 'Command+Shift+[',
    'layout:horizontal': 'Command+Shift+]',
  },
};

async function temporary() {
  const path = join(await mkdtemp(join(tmpdir(), 'pmr-prefs-')), 'reader-preferences.json');
  const io = {
    read: () =>
      readFile(path, 'utf8').catch((error) => {
        if (error.code === 'ENOENT') return null;
        throw error;
      }),
    write: (text) => writeFile(path, text),
    modified: () =>
      stat(path).then(
        (info) => info.mtimeMs,
        () => null,
      ),
  };
  return { path, io, file: createPreferenceFile(io) };
}

/** A file Electron wrote with every setting changed, and what Electron reads back. */
async function written() {
  const place = await temporary();
  const electron = await createReaderPreferences(place.path);
  const flags = Object.fromEntries(
    Object.entries(electron.load())
      .filter(([key, value]) => typeof value === 'boolean' && !(key in CHANGED))
      .map(([key, value]) => [key, !value]),
  );
  await electron.save({ ...CHANGED, ...flags });
  return { ...place, settings: electron.load() };
}

const read = async (path) => (await createReaderPreferences(path)).load();

test('every Electron setting has a place', async () => {
  const { settings } = await written();
  const known = new Set([...PLAIN_KEYS.map(([key]) => key), ...OTHER_KEYS]);
  assert.deepEqual(
    Object.keys(settings).filter((key) => !known.has(key)),
    [],
  );
  assert.equal(known.size, Object.keys(settings).length);
});

test('every setting reaches this app and comes back the same', async () => {
  const { file, settings } = await written();
  const here = overlay({}, await file.load());
  for (const [key, path] of PLAIN_KEYS)
    assert.deepEqual(
      path.reduce((value, name) => value[name], here),
      settings[key],
      key,
    );
  assert.equal(here.kernelServices.pdf_inspector, 'custom-aaaaaaaaaaaa');
  assert.equal(here.customServices[0].baseUrl, 'http://127.0.0.1:1/v1');
  assert.deepEqual(here.kernelOpenAI.pdf_math_fast, {
    model: 'gpt-y',
    baseUrl: 'https://api.example/v1',
  });
  assert.equal(here.kernelOpenAI.pdf_math_precise.model, 'gpt-z');
  assert.equal(here.chatGPTModel, 'gpt-x');
  const back = applyChanges({}, {}, here);
  for (const [key] of PLAIN_KEYS) assert.deepEqual(back[key], settings[key], key);
});

test('one change here leaves every other Electron setting alone', async () => {
  const { path, file, settings } = await written();
  const before = overlay({}, await file.load());
  const after = { ...before, targetLanguage: 'Korean' };
  await file.update((raw) => applyChanges(raw, before, after));
  assert.deepEqual(await read(path), { ...settings, language: 'Korean' });
});

test('choosing a service keeps the kernel’s other profiles', async () => {
  const { path, file, settings } = await written();
  const before = overlay({}, await file.load());
  const after = {
    ...before,
    kernelServices: { ...before.kernelServices, pdf_math_fast: 'openai' },
  };
  await file.update((raw) => applyChanges(raw, before, after));
  const now = await read(path);
  const { pdf_math_fast: fast, ...others } = now.translationServices;
  const { pdf_math_fast: was, ...untouched } = settings.translationServices;
  assert.deepEqual(others, untouched);
  assert.equal(fast.id, 'openai');
  assert.deepEqual(fast.values, { base_url: 'https://api.example/v1', model: 'gpt-y' });
  assert.deepEqual(fast.profiles, was.profiles);
  assert.deepEqual(now.translationServiceHistory, settings.translationServiceHistory);
});

test('a file this app starts is valid in Electron', async () => {
  const { settings } = await written();
  const here = overlay({}, settings);
  const { path, file } = await temporary();
  await file.update((raw) => moveInto(raw, here).raw);
  const now = await read(path);
  for (const [key] of PLAIN_KEYS) assert.deepEqual(now[key], settings[key], key);
  assert.deepEqual(now.customTranslationServices, settings.customTranslationServices);
  assert.equal(now.translationServices.pdf_inspector.id, 'custom-aaaaaaaaaaaa');
});

test('the move adds what only this app has, and can be repeated', async () => {
  const { path, file, settings } = await written();
  const saved = {
    targetLanguage: 'French',
    customServices: [
      { id: 'custom-bbbbbbbbbbbb', name: 'Same', baseUrl: 'http://127.0.0.1:1/v1/', model: 'm' },
      { id: 'custom-cccccccccccc', name: 'New', baseUrl: 'http://127.0.0.1:2/v1', model: 'n' },
    ],
    glossaries: [{ id: 'g2', name: 'Mine', enabled: true, entries: [] }],
  };
  let ids;
  const move = (raw) => {
    const moved = moveInto(raw, saved);
    ids = moved.ids;
    return moved.raw;
  };
  await file.update(move);
  assert.deepEqual(ids, { 'custom-bbbbbbbbbbbb': 'custom-aaaaaaaaaaaa' });
  const now = await read(path);
  assert.equal(now.language, settings.language);
  assert.deepEqual(
    now.customTranslationServices.map((service) => service.id),
    ['custom-aaaaaaaaaaaa', 'custom-cccccccccccc'],
  );
  assert.deepEqual(
    now.glossaries.map((library) => library.id),
    ['g1', 'g2'],
  );
  const first = await readFile(path, 'utf8');
  await file.update(move);
  assert.equal(await readFile(path, 'utf8'), first);
});

test('unknown keys survive, and a damaged file is never replaced', async () => {
  const { path, file } = await written();
  const raw = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...raw, future: { a: 1 } }));
  await file.update((value) => ({ ...value, concurrency: 3 }));
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).future, { a: 1 });
  for (const damaged of ['{"engine":', '[]', '']) {
    await writeFile(path, damaged);
    await assert.rejects(file.update((value) => ({ ...value, concurrency: 4 })));
    await assert.rejects(file.load());
    assert.equal(await readFile(path, 'utf8'), damaged);
  }
});

test('changes made one after another are all kept, and only others’ writes count as new', async () => {
  const { path, file } = await written();
  await file.load();
  await Promise.all([
    file.update((raw) => ({ ...raw, concurrency: 3 })),
    file.update((raw) => ({ ...raw, pageConcurrency: 4 })),
  ]);
  const now = await read(path);
  assert.deepEqual([now.concurrency, now.pageConcurrency], [3, 4]);
  assert.equal(await file.loadChanged(), null);
  await new Promise((done) => setTimeout(done, 20));
  const electron = await createReaderPreferences(path);
  await electron.save({ concurrency: 9 });
  assert.equal((await file.loadChanged()).concurrency, 9);
  assert.equal(await file.loadChanged(), null);
});
