import test from 'node:test';
import assert from 'node:assert/strict';
import { createReaderTasks } from '../../src/features/translation/reader-tasks.mjs';

function ref(value) {
  return { value };
}

function deferred() {
  let resolve;
  const promise = new Promise((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function fixture({ statusResponses = [], noted = [] } = {}) {
  const posts = [];
  const gates = [];
  const deletes = [];
  const statuses = [];
  const foreground = ref(true);
  const api = async (path, options = {}) => {
    if (path === '/api/reader-tasks') {
      const body = JSON.parse(options.body);
      const gate = deferred();
      posts.push(body);
      gates.push({ body, ...gate });
      return gate.promise;
    }
    if (path.startsWith('/api/reader-tasks/') && !options.method) {
      const index = statuses.length;
      statuses.push(index);
      return statusResponses[Math.min(index, statusResponses.length - 1)] || null;
    }
    if (path.startsWith('/api/reader-tasks/') && options.method === 'DELETE') {
      deletes.push(path);
      return {};
    }
    throw Error(`Unexpected API request: ${path}`);
  };
  const session = {
    documentId: 'document',
    epoch: 1,
    pages: ref(Array.from({ length: 3 }, (_, index) => ({ number: index + 1, height: 800 }))),
  };
  const preferences = {
    engine: ref('pdf_inspector'),
    language: ref('English'),
    sourceLanguage: ref(''),
    concurrency: ref(2),
    pageConcurrency: ref(2),
    reuseTranslations: ref(true),
    paragraphContinuationDetection: ref(false),
    jevApiToken: ref(''),
    remoteKernelEnabled: ref(false),
    remoteKernelUrl: ref(''),
    remoteKernelService: ref(''),
    loadingPreferences: false,
  };
  const translationState = {
    forceRetranslation: false,
    translateAllPages: false,
    running: 0,
    pageRunning: 0,
    queue: [],
    pageQueue: [],
  };
  const tasks = createReaderTasks({
    session,
    preferences,
    translationState,
    provider: {
      activeGlossary: ref([]),
      currentTranslationService: ref({ id: 'auto', values: {} }),
      historyTracker: { begin: ({ kernel, service }) => `${kernel}/${service}` },
    },
    activity: { foreground },
    actions: {
      backendRequests: { api },
      preferencePersistence: { currentKernelAdvancedOptions: () => ({}) },
      translationScope: { readingTranslationPages: () => [] },
      rootActions: {
        noteTranslationService: ({ headers }) => noted.push(headers.get('X-Free-Service-Notice')),
      },
      translationHistory: {
        recordServiceOutcome: ({ headers }, request) =>
          noted.push([request, headers.get('X-Translation-Outcome')]),
      },
    },
  });
  return { tasks, posts, gates, deletes, statuses, foreground, session, preferences };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(predicate(), 'condition did not settle');
}

function response(id, body) {
  return {
    id,
    state: 'running',
    pages: body.pages.map(({ number }) => ({ number, state: 'queued', progress: null })),
    completed: 0,
    total: body.pages.length,
  };
}

test('coalesces overlapping manual scopes before resolving either caller', async () => {
  const f = fixture();
  const first = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
  await waitFor(() => f.gates.length === 1);

  const second = f.tasks.submitScope({ pages: [2], layoutPages: [2] });
  f.gates[0].resolve(response('task-1', f.gates[0].body));
  await waitFor(() => f.gates.length === 2);
  f.gates[1].resolve(response('task-1', f.gates[1].body));

  const [firstResult, secondResult] = await Promise.all([first, second]);
  assert.deepEqual(
    f.posts.map((body) => body.pages.map(({ number }) => number)),
    [[1], [1, 2]],
  );
  assert.deepEqual(firstResult.pages, [1, 2]);
  assert.deepEqual(secondResult.pages, [1, 2]);
  assert.equal(firstResult.taskId, 'task-1');
});

test('cancels an in-flight submission and deletes its stale task result', async () => {
  const f = fixture();
  const pending = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
  await waitFor(() => f.gates.length === 1);

  await f.tasks.cancelTranslationTask();
  f.gates[0].resolve(response('stale-task', f.gates[0].body));

  assert.equal(await pending, null);
  assert.deepEqual(f.deletes, ['/api/reader-tasks/stale-task']);
  assert.equal(f.tasks.readerTaskSnapshot(), null);
});

test('settings changes supersede an in-flight task before creating the replacement', async () => {
  const f = fixture();
  const oldTask = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
  await waitFor(() => f.gates.length === 1);

  f.preferences.language.value = 'Japanese';
  const newTask = f.tasks.submitScope({ pages: [2], layoutPages: [2] });
  f.gates[0].resolve(response('obsolete-task', f.gates[0].body));
  await waitFor(() => f.gates.length === 2);
  assert.deepEqual(f.deletes, ['/api/reader-tasks/obsolete-task']);
  f.gates[1].resolve(response('replacement-task', f.gates[1].body));

  assert.equal(await oldTask, null);
  const result = await newTask;
  assert.equal(result.taskId, 'replacement-task');
  assert.equal(f.posts[1].settings.language, 'Japanese');
});

test('restores a task snapshot without submitting a duplicate task', async () => {
  const original = fixture();
  const pending = original.tasks.submitScope({ pages: [1], layoutPages: [1] });
  await waitFor(() => original.gates.length === 1);
  original.gates[0].resolve(response('restored-task', original.gates[0].body));
  const snapshot = await pending;

  const restored = fixture();
  const metadata = await restored.tasks.restoreServiceMode(snapshot);
  const result = await restored.tasks.submitScope({ pages: [1], layoutPages: [1] });

  assert.equal(restored.posts.length, 0);
  assert.equal(metadata.taskId, 'restored-task');
  assert.equal(result.taskId, 'restored-task');
  assert.equal(result.settingsKey, snapshot.settingsKey);
});

test('sends the page count and the skip-references setting only when enabled', async () => {
  const f = fixture();
  const first = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
  await waitFor(() => f.gates.length === 1);
  f.gates[0].resolve(response('task-1', f.gates[0].body));
  await first;
  assert.equal(f.posts[0].pageCount, 3);
  assert.equal('skipReferences' in f.posts[0].settings, false);

  f.preferences.skipReferences = ref(true);
  const second = f.tasks.submitScope({ pages: [2], layoutPages: [2] });
  await waitFor(() => f.gates.length === 2);
  f.gates[1].resolve(response('task-2', f.gates[1].body));
  await second;
  assert.equal(f.posts[1].settings.skipReferences, true);
});

test('waitForPage polls progress without fetching a running page', async () => {
  const f = fixture({
    statusResponses: [
      {
        id: 'task-1',
        state: 'running',
        pages: [{ number: 1, state: 'queued', progress: null }],
        completed: 0,
        total: 1,
      },
      {
        id: 'task-1',
        state: 'running',
        pages: [{ number: 1, state: 'running', progress: { percent: 37 } }],
        completed: 0,
        total: 1,
      },
      {
        id: 'task-1',
        state: 'complete',
        pages: [{ number: 1, state: 'done', progress: null }],
        completed: 1,
        total: 1,
      },
    ],
  });
  const originalFetch = globalThis.fetch;
  const pageRequests = [];
  const progress = [];
  globalThis.fetch = async (url) => {
    pageRequests.push(url);
    return Response.json({ paragraphs: [] });
  };
  try {
    const pending = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => f.gates.length === 1);
    f.gates[0].resolve(response('task-1', f.gates[0].body));
    await pending;
    const result = await f.tasks.waitForPage(1, { onProgress: (value) => progress.push(value) });
    assert.equal(result.kind, 'inspector');
    assert.equal(pageRequests.length, 1);
    assert.deepEqual(progress, [null, { percent: 37 }, null]);
    assert.equal(f.statuses.length, 3);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('waitForPage falls back to the page endpoint when state is missing', async () => {
  const f = fixture({
    statusResponses: [
      {
        id: 'task-1',
        state: 'complete',
        pages: [{ number: 1 }],
        completed: 1,
        total: 1,
      },
    ],
  });
  const originalFetch = globalThis.fetch;
  const pageRequests = [];
  globalThis.fetch = async (url) => {
    pageRequests.push(url);
    return new Response(null, { status: 204 });
  };
  try {
    const pending = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => f.gates.length === 1);
    f.gates[0].resolve(response('task-1', f.gates[0].body));
    await pending;
    const result = await f.tasks.waitForPage(1);
    assert.equal(result.kind, 'empty');
    assert.equal(pageRequests.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('waitForPage stops on failed, cancelled, switched, or background tasks', async () => {
  const failed = fixture({
    statusResponses: [
      {
        id: 'task-1',
        state: 'failed',
        pages: [{ number: 1, state: 'failed', error: 'provider failed' }],
        completed: 1,
        total: 1,
      },
    ],
  });
  const originalFetch = globalThis.fetch;
  let pageRequests = 0;
  globalThis.fetch = async () => {
    pageRequests++;
    return new Response(null, { status: 204 });
  };
  try {
    const pending = failed.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => failed.gates.length === 1);
    failed.gates[0].resolve(response('task-1', failed.gates[0].body));
    await pending;
    await assert.rejects(failed.tasks.waitForPage(1), /provider failed/);
    assert.equal(pageRequests, 0);

    const cancelled = fixture({
      statusResponses: [
        {
          id: 'task-1',
          state: 'cancelled',
          pages: [{ number: 1, state: 'cancelled', progress: null }],
          completed: 1,
          total: 1,
        },
      ],
    });
    const cancelledPending = cancelled.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => cancelled.gates.length === 1);
    cancelled.gates[0].resolve(response('task-1', cancelled.gates[0].body));
    await cancelledPending;
    assert.equal(await cancelled.tasks.waitForPage(1), null);

    const switchedStatus = deferred();
    const switched = fixture({ statusResponses: [switchedStatus.promise] });
    const switchedPending = switched.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => switched.gates.length === 1);
    switched.gates[0].resolve(response('task-1', switched.gates[0].body));
    await switchedPending;
    const switchedWait = switched.tasks.waitForPage(1);
    await waitFor(() => switched.statuses.length === 1);
    switched.session.epoch = 2;
    switchedStatus.resolve({
      id: 'task-1',
      state: 'complete',
      pages: [{ number: 1, state: 'done', progress: null }],
      completed: 1,
      total: 1,
    });
    assert.equal(await switchedWait, null);

    const background = fixture({
      statusResponses: [
        {
          id: 'task-1',
          state: 'complete',
          pages: [{ number: 1, state: 'done', progress: null }],
          completed: 1,
          total: 1,
        },
      ],
    });
    const backgroundPending = background.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => background.gates.length === 1);
    background.gates[0].resolve(response('task-1', background.gates[0].body));
    await backgroundPending;
    background.foreground.value = false;
    assert.equal(await background.tasks.waitForPage(1), null);
    assert.equal(background.statuses.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('a failed page is submitted again only when its retry is requested', async () => {
  const f = fixture({
    statusResponses: [
      {
        id: 'task-1',
        state: 'failed',
        pages: [
          { number: 1, state: 'failed', error: 'offline' },
          { number: 2, state: 'done' },
        ],
        completed: 2,
        total: 2,
      },
    ],
  });
  const scope = { pages: [1, 2], layoutPages: [1, 2] };
  const first = f.tasks.submitScope(scope);
  await waitFor(() => f.gates.length === 1);
  f.gates[0].resolve({ id: 'task-1' });
  await first;
  await assert.rejects(f.tasks.waitForPage(1), /offline/);
  await f.tasks.submitScope(scope);
  await f.tasks.submitScope({ ...scope, retry: [2] });
  assert.equal(f.posts.length, 1);
  const retry = f.tasks.submitScope({ ...scope, retry: [1, 2] });
  await waitFor(() => f.gates.length === 2);
  f.gates[1].resolve({ id: 'task-1' });
  await retry;
  assert.deepEqual(f.posts[1].retry, [1]);
});

test('a page shows its service notice while running and records its outcome at the end', async () => {
  const status = (state, entry) => ({
    id: 'task-1',
    state,
    pages: [{ number: 1, state, ...entry }],
    completed: 0,
    total: 1,
  });
  const wait = async (statusResponses) => {
    const noted = [];
    const f = fixture({ statusResponses, noted });
    const submitted = f.tasks.submitScope({ pages: [1], layoutPages: [1] });
    await waitFor(() => f.gates.length === 1);
    f.gates[0].resolve({ id: 'task-1' });
    await submitted;
    await f.tasks.waitForPage(1).catch(() => {});
    return noted;
  };
  const running = status('running', { headers: { 'x-free-service-notice': '1' } });
  const failed = status('failed', { headers: { 'x-translation-outcome': 'error' } });
  assert.deepEqual(await wait([running, failed]), ['1', null, ['pdf_inspector/auto', 'error']]);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    Response.json({ paragraphs: [] }, { headers: { 'X-Translation-Outcome': 'success' } });
  try {
    assert.deepEqual(await wait([status('done')]), [null, ['pdf_inspector/auto', 'success']]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
