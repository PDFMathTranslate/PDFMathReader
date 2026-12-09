import assert from 'node:assert/strict';
import test from 'node:test';
import { createRenderer } from 'vue';
import { useAnnotationPersistence } from '../../src/features/annotations/useAnnotationPersistence.mjs';

function fixture(notifyCopy) {
  let result;
  const renderer = createRenderer({
    createComment: () => ({}),
    createElement: () => ({}),
    createText: () => ({}),
    insert() {},
    remove() {},
    setText() {},
    setElementText() {},
    patchProp() {},
    parentNode: () => null,
    nextSibling: () => null,
  });
  const app = renderer.createApp({
    setup() {
      result = useAnnotationPersistence(notifyCopy);
      return () => null;
    },
  });
  app.mount({});
  return { result, cleanup: () => app.unmount() };
}

test('flush retries the latest captured annotation snapshot after a failed save', async () => {
  const originalWindow = globalThis.window,
    notices = [],
    calls = [];
  let attempts = 0;
  globalThis.window = {
    previewAnnotations: {
      save: async (value) => {
        calls.push(value);
        if (++attempts === 1) throw new Error('offline');
      },
    },
  };
  const f = fixture((...args) => notices.push(args));
  try {
    f.result.annotationKey.value = 'document-before-close';
    f.result.annotationNativeRefs.value = [{ id: 'native-reference' }];
    f.result.saveAnnotations([
      {
        id: 'annotation',
        page: 1,
        animateUntil: 123,
      },
    ]);
    f.result.annotationKey.value = 'document-after-switch';

    await f.result.flushAnnotations();

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    assert.equal(calls[0].key, 'document-before-close');
    assert.deepEqual(calls[0].nativeRefs, [{ id: 'native-reference' }]);
    assert.equal('animateUntil' in calls[0].annotations[0], false);
    assert.deepEqual(notices, [
      ['Could not save annotations: offline', 5000],
      ['Annotations saved automatically'],
    ]);
  } finally {
    f.cleanup();
    globalThis.window = originalWindow;
  }
});

test('flush rejects when the retry of the latest annotation snapshot fails', async () => {
  const originalWindow = globalThis.window,
    notices = [];
  let attempts = 0;
  globalThis.window = {
    previewAnnotations: {
      save: async () => {
        attempts++;
        throw new Error('still offline');
      },
    },
  };
  const f = fixture((...args) => notices.push(args));
  try {
    f.result.annotationKey.value = 'document';
    f.result.saveAnnotations([{ id: 'annotation', page: 1 }]);

    await assert.rejects(f.result.flushAnnotations(), /still offline/);

    assert.equal(attempts, 2);
    assert.deepEqual(notices, [
      ['Could not save annotations: still offline', 5000],
      ['Could not save annotations: still offline', 5000],
    ]);
  } finally {
    f.cleanup();
    globalThis.window = originalWindow;
  }
});

test('coalesces pending snapshots by document key without replacing an in-flight write', async () => {
  const originalWindow = globalThis.window,
    calls = [],
    notices = [];
  let releaseFirst, firstStartedResolve;
  const firstStarted = new Promise((resolve) => (firstStartedResolve = resolve));
  globalThis.window = {
    previewAnnotations: {
      save: async (value) => {
        calls.push(value);
        if (calls.length === 1) {
          firstStartedResolve();
          await new Promise((resolve) => (releaseFirst = resolve));
        }
      },
    },
  };
  const f = fixture((...args) => notices.push(args));
  try {
    f.result.annotationKey.value = 'first-document';
    f.result.saveAnnotations([{ id: 'first' }]);
    await firstStarted;

    f.result.saveAnnotations([{ id: 'second-first' }]);
    f.result.saveAnnotations([{ id: 'latest-first' }]);
    f.result.annotationKey.value = 'second-document';
    f.result.saveAnnotations([{ id: 'second' }]);
    const flushed = f.result.flushAnnotations();
    releaseFirst();
    await flushed;

    assert.deepEqual(
      calls.map(({ key, annotations }) => ({ key, annotations })),
      [
        { key: 'first-document', annotations: [{ id: 'first' }] },
        { key: 'first-document', annotations: [{ id: 'latest-first' }] },
        { key: 'second-document', annotations: [{ id: 'second' }] },
      ],
    );
    assert.deepEqual(notices, [
      ['Annotations saved automatically'],
      ['Annotations saved automatically'],
    ]);
  } finally {
    f.cleanup();
    globalThis.window = originalWindow;
  }
});

test('flush retries the newest coalesced snapshot after a pending write fails', async () => {
  const originalWindow = globalThis.window,
    calls = [],
    notices = [];
  let rejectFirst, firstStartedResolve;
  const firstStarted = new Promise((resolve) => (firstStartedResolve = resolve));
  globalThis.window = {
    previewAnnotations: {
      save: async (value) => {
        calls.push(value);
        if (calls.length === 1) {
          firstStartedResolve();
          await new Promise((_, reject) => (rejectFirst = reject));
        }
      },
    },
  };
  const f = fixture((...args) => notices.push(args));
  try {
    f.result.annotationKey.value = 'document';
    f.result.saveAnnotations([{ id: 'old' }]);
    const flushed = f.result.flushAnnotations();
    f.result.saveAnnotations([{ id: 'newest' }]);
    await firstStarted;
    rejectFirst(new Error('offline'));
    await flushed;

    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    assert.deepEqual(calls[0].annotations, [{ id: 'newest' }]);
    assert.deepEqual(notices, [
      ['Could not save annotations: offline', 5000],
      ['Annotations saved automatically'],
    ]);
  } finally {
    f.cleanup();
    globalThis.window = originalWindow;
  }
});
