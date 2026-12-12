import test from 'node:test';
import assert from 'node:assert/strict';
import { createMathTranslation } from '../../src/features/translation/math-translation.mjs';

test('a late translation releases its PDF without replacing the new page or its preview', async () => {
  const loading = Promise.withResolvers();
  const started = Promise.withResolvers();
  const destroyed = [];
  const previews = [];
  const task = (id, promise) => ({ promise, destroy: async () => destroyed.push(id) });
  const current = { loadingTask: task('current') };
  const session = {
    epoch: 1,
    getDocument() {
      if (session.epoch === 1) {
        started.resolve();
        return task('late', loading.promise);
      }
      return task('current', Promise.resolve(current));
    },
  };
  const page = { number: 1, mathDocument: { loadingTask: task('previous') } };
  const { mathPage } = createMathTranslation({
    session,
    preferences: { remoteKernelUrl: { value: '' }, remoteKernelEnabled: { value: false } },
    feedback: { error: { value: '' } },
    translationState: {},
    provider: {},
    actions: {
      readerTasks: {
        enabled: () => true,
        submitScope: async () => {},
        waitForPage: async () => ({ kind: 'math', layoutKey: 'page', data: new Uint8Array() }),
      },
      backendRequests: {
        api: async () => ({ paragraphs: [{ translation: 'revision ' + session.epoch }] }),
      },
      rootActions: {},
      readerPreview: { queuePreview: (p) => previews.push(p.mathDocument) },
      kernelSettings: { reportKernelFailure: assert.fail },
    },
  });
  const late = mathPage(page, session.epoch);
  await started.promise;
  await mathPage(page, ++session.epoch);
  loading.resolve({ loadingTask: task('late') });
  await late;
  assert.equal(page.mathDocument, current);
  assert.equal(page.blocks[0].translation, 'revision 2');
  assert.deepEqual(previews, [current]);
  assert.deepEqual(destroyed, ['previous', 'late']);
});
