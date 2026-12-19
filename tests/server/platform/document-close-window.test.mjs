import test from 'node:test';
import assert from 'node:assert/strict';
import { registerDocumentIPC } from '../../../electron/main/ipc/document-ipc.mjs';
import { takeStagedPDF } from '../../../electron/main/services/documents.mjs';
function fixture(otherStates, options = {}) {
  const handlers = new Map(),
    current = { id: 1, isDestroyed: () => false };
  const state = {
    documentIdentity: 'current.pdf',
    performance: { hasDocument: true },
    documents: [],
    annotationSources: new Map(),
    tickets: new Map(),
  };
  const windows = new Map([
    [current, state],
    ...otherStates.map((other, i) => [
      { id: i + 2, isDestroyed: () => !!other.destroyed },
      { performance: { hasDocument: false }, documents: [], ...other },
    ]),
  ]);
  const closed = [];
  registerDocumentIPC({
    handle: (name, fn) => handlers.set(name, fn),
    trustedWindow: () => current,
    registry: { windows, stateFor: () => state },
    readSystemPDF: options.readSystemPDF,
    rememberClosedTab: options.rememberClosedTab,
    documentSession: {
      close: async (id) => {
        closed.push(id);
        options.order?.push('session');
      },
    },
    releaseCompanionDocument: async () => options.order?.push('release'),
  });
  return {
    next: () => handlers.get('documents:next')({}),
    close: () => handlers.get('documents:closed')({}),
    closed,
    state,
  };
}
test('another document or queued document closes the current window after session persistence', async () => {
  for (const other of [{ documentIdentity: 'other.pdf' }, { documents: ['opening.pdf'] }]) {
    const f = fixture([other]);
    assert.deepEqual(await f.close(), { closeWindow: true });
    assert.deepEqual(f.closed, [1]);
    assert.equal(f.state.documentIdentity, null);
    assert.equal(f.state.performance.hasDocument, false);
  }
});
test('blank, settings, closing and destroyed windows do not remove the last document window', async () => {
  const f = fixture([
    {},
    { settingsOwner: {}, documentIdentity: 'settings' },
    { closing: true, documentIdentity: 'closing.pdf' },
    { destroyed: true, documentIdentity: 'gone.pdf' },
  ]);
  assert.deepEqual(await f.close(), { closeWindow: false });
  assert.deepEqual(f.closed, [1]);
});

test('a document without a path closes its window too, and a start page does not', async () => {
  for (const source of [{ preserveWithoutPath: true }, null]) {
    const f = fixture([{ documentIdentity: 'other.pdf' }]);
    f.state.documentIdentity = null;
    // The renderer ends the performance record before it reports the close.
    f.state.performance.hasDocument = false;
    f.state.unkeyedAnnotationSource = source;
    assert.deepEqual(await f.close(), { closeWindow: !!source });
  }
});

test('desktop ownership releases after the persisted document session closes', async () => {
  const order = [];
  const f = fixture([], { order });
  await f.close();
  assert.deepEqual(order, ['session', 'release']);
});

test('system opens hand off bytes once, keep the path for Recents and release sources on close', async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  for (const name of ['paper.pdf', 'book.epub']) {
    const path = '/books/' + name;
    const f = fixture([], {
      readSystemPDF: async () => ({ name, bytes }),
      rememberClosedTab: () => assert.equal(f.state.unkeyedAnnotationSource.path, path),
    });
    f.state.documents.push(path);
    const delivery = await f.next();
    assert.equal(delivery.size, bytes.length);
    assert.equal(delivery.bytes, undefined);
    assert.throws(() => takeStagedPDF(fixture([]).state, delivery.ticket));
    assert.equal(takeStagedPDF(f.state, delivery.ticket), bytes);
    assert.throws(() => takeStagedPDF(f.state, delivery.ticket));
    assert.equal(f.state.tickets.get(delivery.ticket), path);
    const source = f.state.unkeyedAnnotationSource;
    assert.equal(source.bytes, name.endsWith('.epub') ? bytes : undefined);
    f.state.annotationSources.set('recent', source);
    await f.close();
    assert.equal(f.state.unkeyedAnnotationSource, null);
    assert.equal(f.state.annotationSources.size, 0);
    assert.equal(f.state.tickets.size, 0);
  }
});

test('restoring a queued EPUB or pathless tab keeps the editable PDF and its view', async () => {
  for (const path of ['/books/book.epub', undefined]) {
    const f = fixture([]);
    const bytes = new Uint8Array([1, 2, 3]);
    const resumeView = { page: 12, zoom: 2 };
    const document = { name: path ? 'book.epub' : 'sample.pdf', bytes, resumeView };
    if (path) {
      document.ticket = 'resume';
      f.state.tickets.set(document.ticket, path);
    }
    f.state.documents.push(document);
    await f.close();
    const delivery = await f.next();
    assert.equal(delivery.bytes, undefined);
    assert.deepEqual(delivery.resumeView, resumeView);
    assert.equal(takeStagedPDF(f.state, delivery.ticket), bytes);
    assert.equal(f.state.unkeyedAnnotationSource.bytes, bytes);
    assert.equal(f.state.unkeyedAnnotationSource.path, path);
    assert.equal(f.state.unkeyedAnnotationSource.preserveWithoutPath, !path);
    assert.throws(() => takeStagedPDF(f.state, delivery.ticket));
  }
});
