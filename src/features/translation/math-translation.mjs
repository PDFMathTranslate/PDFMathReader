import { t } from '../../i18n/index.mjs';
import { reactive, markRaw } from 'vue';
import { restoreFormulaPlaceholders } from './formula-placeholders.mjs';

export function createMathTranslation({
  translationState,
  preferences,
  session,
  feedback,
  provider,
  search,
  shell,
  actions,
}) {
  async function installTranslation(p, token, data, layout, cached, model) {
    const blocks = layout.paragraphs.map((b) =>
      reactive({
        ...restoreFormulaPlaceholders(b),
        math: true,
        status: 'ready',
        translated: true,
        cached,
        translationModel: model,
        error: '',
      }),
    );
    const task = session.getDocument({ data });
    let document;
    try {
      document = await task.promise;
    } finally {
      // Reset or close may have run while the shared PDF worker was parsing.
      // Only this task owns the late result, never a newer page translation.
      if (!document || token !== session.epoch) void task.destroy().catch(() => {});
    }
    if (token !== session.epoch) return;
    const previous = p.mathDocument;
    p.cached = cached;
    p.translationModel = model;
    p.blocks = blocks;
    p.mathDocument = markRaw(document);
    if (previous && previous !== document) void previous.loadingTask.destroy().catch(() => {});
    p.status = 'ready';
    p.translationActivity = '';
    p.kernelProgress = null;
    p.message = '';
    actions.readerPreview.queuePreview(p);
  }

  async function mathPageFromReaderTask(p, token, manual, retry) {
    const readerTasks = actions.readerTasks;
    const historyRequest = provider.historyTracker?.begin({
      kernel: preferences.engine.value,
      service: provider.currentTranslationService.value.id || 'auto',
      epoch: token,
    });
    await readerTasks.submitScope({
      pages: [p.number],
      retry: retry ? [p.number] : [],
      manual,
      translateAllPages: translationState.translateAllPages === true,
    });
    if (token !== session.epoch) return;
    p.kernelProgress = null;
    p.translationActivity = 'cache';
    p.status = 'detecting';
    p.message = t('pageStatus.loadingTranslationPage');
    const result = await readerTasks.waitForPage(p.number, {
      token,
      onProgress: (progress, translating) => {
        if (token !== session.epoch || p.status !== 'detecting') return;
        p.kernelProgress = progress;
        if (translating) p.translationActivity = 'translating';
      },
    });
    if (token !== session.epoch) return;
    if (!result) {
      p.status = 'idle';
      p.translationActivity = '';
      return;
    }
    if (result.kind === 'empty') {
      p.blocks = [];
      p.status = 'ready';
      p.translationActivity = '';
      p.message = result.skipped ? '' : t('pageStatus.noReadableText');
      return;
    }
    if (result.kind !== 'math') throw Error('Reader translation task returned an unexpected page');
    actions.rootActions.noteTranslationService?.(result.response);
    if (historyRequest)
      actions.translationHistory?.recordServiceOutcome(result.response, historyRequest);
    const layout = await actions.backendRequests.api(
      '/api/math-layout/' + encodeURIComponent(result.layoutKey),
    );
    if (token !== session.epoch) return;
    await installTranslation(
      p,
      token,
      result.data,
      layout,
      result.cached === true,
      result.model || '',
    );
  }

  async function mathPage(p, token, manual = false) {
    // Experimental: the server only uses the remote kernel after its health check passes.
    const remoteUrl = preferences.remoteKernelUrl.value.trim();
    const remoteKernel =
      preferences.remoteKernelEnabled.value && remoteUrl
        ? { url: remoteUrl, service: preferences.remoteKernelService.value.trim() }
        : undefined;
    const retry = p.status === 'error';
    feedback.error.value = '';
    p.kernelProgress = null;
    p.translationActivity = 'cache';
    p.status = 'detecting';
    p.message = t('pageStatus.loadingTranslationPage');
    try {
      if (actions.readerTasks?.enabled?.()) {
        await mathPageFromReaderTask(p, token, manual, retry);
        return;
      }
      const controller = new AbortController();
      translationState.controllers.add(controller);
      translationState.translationRequests.set(controller, { page: p.number, manual });
      let response;
      let progressTimer,
        polling = false,
        pollingStopped = false;
      const progressId = crypto.randomUUID();
      const historyRequest = provider.historyTracker.begin({
        kernel: preferences.engine.value,
        service: provider.currentTranslationService.value.id || 'auto',
        epoch: token,
      });
      try {
        const request = (cacheOnly) =>
          fetch(
            '/api/math-page?' +
              new URLSearchParams({
                engine: preferences.engine.value,
                page: p.number,
                language: preferences.language.value,
                threads: preferences.concurrency.value,
                pageLimit: preferences.pageConcurrency.value,
              }),
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                cacheOnly,
                ...(cacheOnly ? {} : { progressId }),
                documentId: session.documentId,
                sourceLanguage: preferences.sourceLanguage.value,
                reuseTranslations: preferences.reuseTranslations.value,
                remoteKernel,
                forceRetranslation: translationState.forceRetranslation,
                paragraphContinuationDetection: preferences.paragraphContinuationDetection.value,
                jevApiToken: preferences.jevApiToken.value,
                glossary: provider.activeGlossary.value,
                advancedOptions: actions.preferencePersistence.currentKernelAdvancedOptions(),
                translationService: provider.currentTranslationService.value,
              }),
              signal: controller.signal,
            },
          );
        response = await request(true);
        if (token !== session.epoch) return;
        if (response.status === 204) {
          p.translationActivity = 'translating';
          const poll = async () => {
            if (polling || controller.signal.aborted || token !== session.epoch) return;
            polling = true;
            try {
              const result = await fetch('/api/math-progress/' + progressId, {
                signal: controller.signal,
              });
              if (result.ok && result.status !== 204) {
                const progress = await result.json();
                if (
                  !pollingStopped &&
                  !controller.signal.aborted &&
                  token === session.epoch &&
                  p.status === 'detecting'
                )
                  p.kernelProgress = progress;
              }
            } catch {
            } finally {
              polling = false;
            }
          };
          progressTimer = setInterval(poll, 250);
          response = await request(false);
        }
        actions.rootActions.noteTranslationService(response);
        actions.translationHistory.recordServiceOutcome(
          response,
          historyRequest,
          controller.signal,
        );
        if (!response.ok) throw Error((await response.json()).error);
        const cacheHit = response.headers.get('X-Translation-Cache') === 'hit',
          translationModel = response.headers.get('X-Translation-Model') || '';
        const data = await response.arrayBuffer();
        const layout = await actions.backendRequests.api(
          '/api/math-layout/' + response.headers.get('X-Layout-Key'),
        );
        if (token !== session.epoch) return;
        await installTranslation(p, token, data, layout, cacheHit, translationModel);
      } finally {
        pollingStopped = true;
        clearInterval(progressTimer);
        if (token === session.epoch) p.kernelProgress = null;
        translationState.controllers.delete(controller);
        translationState.translationRequests.delete(controller);
      }
    } catch (e) {
      if (token === session.epoch) {
        p.status = e.name === 'AbortError' ? 'idle' : 'error';
        p.message = e.name === 'AbortError' ? '' : e.message;
        if (e.name !== 'AbortError') {
          feedback.error.value = e.message;
          actions.kernelSettings.reportKernelFailure(e.message);
        }
      }
    }
  }

  function resetTranslations(clearFrontendCache = false) {
    if (search.searchOpen.value) actions.rootActions.closeSearch();
    shell.selectedParagraph.value = null;
    actions.documentLifecycle.cancel();
    if (clearFrontendCache) actions.canvasRendering.resetBitmaps();
    for (const p of session.pages.value) {
      p.mathDocument?.loadingTask.destroy();
      p.mathDocument = null;
      p.blocks = [];
      p.cached = false;
      p.translationModel = '';
      p.kernelProgress = null;
      p.status = 'idle';
      p.message = '';
    }
    actions.canvasRendering.renderPages();
  }
  return { mathPage, resetTranslations };
}
