// The NSH app's documents through Electron's companion document store and routes, with a stub
// iPad speaking Electron's companion protocol over HTTP: the bridge's files, desktop claims
// against device sessions, a device's annotations, edited PDF and import coming back.
// Run: node --test backend/companion-bridge.test.mjs (inside nsh/).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import express from 'express';
import { PDFDocument } from 'pdf-lib';
import { createCompanionDocumentStore } from '../../server/documents/companion-document-store.mjs';
import { registerCompanionRoutes } from '../../server/http/companion-routes.mjs';
import { createBridge } from './companion-bridge.mjs';

const TOKEN = 'ABCD-EFGH-JKLM';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function pdfBytes(pages, title = '') {
  const pdf = await PDFDocument.create();
  if (title) pdf.setTitle(title);
  for (let page = 0; page < pages; page++) pdf.addPage([612, 792]);
  return Buffer.from(await pdf.save({ useObjectStreams: false }));
}

const highlight = (id, page) => ({
  id,
  page,
  kind: 'highlight',
  origin: 'source',
  text: `Text on page ${page}`,
  comment: '',
  color: '#FFFF00',
  rects: [{ x: 72, y: 72, width: 200, height: 14 }],
  createdAt: '2026-12-18T00:00:00.000Z',
  modifiedAt: '2026-12-18T00:00:00.000Z',
});

const nshLink = {
  id: 'link-1',
  origin: { page: 0, box: { x: 10, y: 20, width: 100, height: 12 } },
  result: { page: 1, box: { x: 20, y: 30, width: 100, height: 12 }, blockId: 'p:3' },
};

async function setup() {
  const dataDir = await mkdtemp(join(tmpdir(), 'pmr-bridge-'));
  await mkdir(join(dataDir, 'library'), { recursive: true });
  const libraryPath = join(dataDir, 'library', 'doc1.pdf');
  await writeFile(libraryPath, await pdfBytes(2));
  const bridge = await createBridge(dataDir);
  const library = (annotations = [highlight('h1', 0)]) => [
    {
      nshId: 'doc1',
      title: 'Paper',
      path: libraryPath,
      pinned: true,
      openedAt: Date.parse('2026-12-18T01:00:00.000Z'),
      annotations,
      quickLinks: [nshLink],
      view: { page: 2, zoom: 1.5, fit: 'width', columns: 1, direction: 'vertical', sidebar: true },
    },
  ];
  const store = await createCompanionDocumentStore(bridge.documentsOptions);
  const app = express();
  const routes = registerCompanionRoutes(app, {
    token: TOKEN,
    engines: { check: async (id) => ({ id, available: false }), translate: async () => null },
    providerRuntime: {},
    pageLimiter: { run: (fn) => fn() },
    proxyJobs: new Map(),
    origin: () => 'http://127.0.0.1:1',
    appVersion: 'nsh-test',
    maxDocumentBytes: 10 * 1024 * 1024,
    documents: store,
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/companion/v1`;
  /** The stub iPad: Electron's companion protocol with the pairing code. */
  const ipad = async (path, method = 'GET', body) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'X-PDFMathReader-Device-Name': 'Test iPad',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  const close = async () => {
    routes.cancelAll?.();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  };
  return { dataDir, libraryPath, bridge, library, store, ipad, close };
}

const session = { deviceID: 'ipad-1', deviceName: 'Test iPad', sessionID: 'ipad-session-1' };

function upload(snapshot, overrides = {}) {
  const bytes = Buffer.from(snapshot.pdf, 'base64');
  return {
    requestID: 'request-1',
    revision: snapshot.revision,
    pdf: snapshot.pdf,
    sha256: sha(bytes),
    byteCount: bytes.length,
    pageCount: snapshot.pageCount,
    release: true,
    ...overrides,
  };
}

test('the library reaches the iPad in Electron’s shapes, pages counted from 1', async () => {
  const env = await setup();
  try {
    const ids = await env.bridge.push(env.library());
    assert.deepEqual(ids, { doc1: 'doc1' });
    const listed = await env.ipad('/documents');
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.documents, [
      { id: 'doc1', title: 'Paper.pdf', pageCount: 2, lastOpened: '2026-12-18T01:00:00.000Z' },
    ]);
    const opened = await env.ipad('/documents/doc1/session', 'POST', session);
    assert.equal(opened.status, 200);
    assert.equal(opened.body.pageCount, 2);
    assert.equal(opened.body.annotations[0].page, 1);
    assert.equal(opened.body.annotations[0].id, 'h1');
    assert.equal(opened.body.quickLinks[0].result.page, 2);
    assert.equal(opened.body.quickLinks[0].result.blockId, 'p:3');
    assert.equal(opened.body.readingState.page, 2);
    assert.equal(opened.body.readingState.scaleMode, 'fitWidth');
    const bridged = (await env.bridge.changes()).length;
    assert.equal(bridged, 0);
    assert.equal((await stat(env.libraryPath)).nlink >= 1, true);
  } finally {
    await env.close();
  }
});

test('this Mac and a device hold a document in turn', async () => {
  const env = await setup();
  try {
    await env.bridge.push(env.library());
    const claimed = await env.store.claimDesktop('doc1', 'desktop-1', 'This Mac');
    assert.equal(claimed.claimed, true);
    const refused = await env.ipad('/documents/doc1/session', 'POST', session);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, 'DOCUMENT_LOCKED');
    assert.equal(refused.body.deviceName, 'This Mac');
    await env.store.releaseDesktop('doc1', 'desktop-1');

    const opened = await env.ipad('/documents/doc1/session', 'POST', session);
    assert.equal(opened.status, 200);
    await assert.rejects(env.store.claimDesktop('doc1', 'desktop-2', 'This Mac'), (error) => {
      assert.equal(error.code, 'DOCUMENT_LOCKED');
      assert.equal(error.deviceName, 'Test iPad');
      return true;
    });
    await env.bridge.push(env.library([]));
    const snapshot = (await env.ipad('/documents/doc1/session', 'POST', session)).body;
    assert.equal(snapshot.annotations.length, 1, 'a held document keeps its files');
    assert.deepEqual(await env.bridge.changes(), [], 'nothing comes back while the iPad holds it');

    const saved = await env.ipad(
      `/documents/doc1/session/${session.sessionID}`,
      'PUT',
      upload(snapshot, {
        annotations: [highlight('h1', 1), { ...highlight('h2', 2), comment: 'From the iPad' }],
        quickLinks: [],
      }),
    );
    assert.equal(saved.status, 200);
    const [change] = await env.bridge.changes();
    assert.equal(change.id, 'doc1');
    assert.equal(change.nshId, 'doc1');
    assert.equal(change.pdf, false);
    assert.deepEqual(
      change.annotations.map((item) => [item.id, item.page, item.comment]),
      [
        ['h1', 0, ''],
        ['h2', 1, 'From the iPad'],
      ],
    );
    assert.deepEqual(change.quickLinks, []);
    await env.bridge.push(env.library());
    assert.equal((await env.bridge.changes()).length, 1, 'the app’s push waits for its takeover');
    await env.bridge.adopted('doc1', 'doc1');
    assert.deepEqual(await env.bridge.changes(), []);
    const again = await env.store.claimDesktop('doc1', 'desktop-3', 'This Mac');
    assert.equal(again.claimed, true);
  } finally {
    await env.close();
  }
});

test('an edited PDF and an imported one come back to the library', async () => {
  const env = await setup();
  try {
    await env.bridge.push(env.library());
    const libraryBytes = await readFile(env.libraryPath);
    const snapshot = (await env.ipad('/documents/doc1/session', 'POST', session)).body;
    const edited = await pdfBytes(2, 'Edited on the iPad');
    const saved = await env.ipad(
      `/documents/doc1/session/${session.sessionID}`,
      'PUT',
      upload(snapshot, {
        pdf: edited.toString('base64'),
        sha256: sha(edited),
        byteCount: edited.length,
        annotations: [highlight('h1', 1)],
        quickLinks: [],
      }),
    );
    assert.equal(saved.status, 200);
    assert.deepEqual(await readFile(env.libraryPath), libraryBytes, 'the library copy stays');
    const [change] = await env.bridge.changes();
    assert.equal(change.pdf, true);
    assert.deepEqual(await readFile(change.path), edited);
    await env.bridge.adopted('doc1', 'doc1-edited');
    assert.equal(env.bridge.companionId('doc1-edited'), 'doc1');

    const imported = await pdfBytes(3, 'From the iPad');
    const created = await env.ipad('/documents/import', 'POST', {
      sourceID: 'ipad-source-1',
      title: 'Notes',
      pdf: imported.toString('base64'),
      sha256: sha(imported),
      byteCount: imported.length,
      pageCount: 3,
    });
    assert.equal(created.status, 201);
    const fresh = (await env.bridge.changes()).find((item) => item.nshId === null);
    assert.equal(fresh.id, created.body.documentID);
    assert.equal(fresh.pdf, true);
    assert.deepEqual(await readFile(fresh.path), imported);
    await env.bridge.adopted(fresh.id, 'doc2');
    const ids = await env.bridge.push([
      ...env.library().map((document) => ({ ...document, nshId: 'doc1-edited' })),
      { nshId: 'doc2', title: 'Notes', path: fresh.path, openedAt: Date.now(), annotations: [] },
    ]);
    assert.deepEqual(ids, { 'doc1-edited': 'doc1', doc2: fresh.id });
    assert.deepEqual(await env.bridge.changes(), []);
    const listed = await env.ipad('/documents');
    assert.deepEqual(
      listed.body.documents.map((item) => [item.id, item.pageCount]),
      [
        ['doc1', 2],
        [fresh.id, 3],
      ],
    );
  } finally {
    await env.close();
  }
});

test('a page edit’s new library document stays the same companion document', async () => {
  const env = await setup();
  try {
    assert.deepEqual(await env.bridge.push(env.library()), { doc1: 'doc1' });
    const editedPath = join(env.dataDir, 'library', 'doc2.pdf');
    await writeFile(editedPath, await pdfBytes(3));
    const edited = {
      ...env.library()[0],
      nshId: 'doc2',
      lineage: ['doc1', 'doc2'],
      path: editedPath,
    };
    assert.deepEqual(await env.bridge.push([edited]), { doc2: 'doc1' });
    const again = { ...edited, nshId: 'doc3', lineage: ['doc1', 'doc2', 'doc3'] };
    assert.deepEqual(await env.bridge.push([again]), { doc3: 'doc1' });
    const listed = await env.ipad('/documents');
    assert.deepEqual(
      listed.body.documents.map((document) => [document.id, document.pageCount]),
      [['doc1', 3]],
    );
    const fresh = { ...env.library()[0], nshId: 'doc4', lineage: ['doc4'], path: editedPath };
    assert.deepEqual(await env.bridge.push([again, fresh]), { doc3: 'doc1', doc4: 'doc4' });
  } finally {
    await env.close();
  }
});
