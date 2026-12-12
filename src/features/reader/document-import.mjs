import { t } from '../../i18n/index.mjs';
import { reactive, nextTick, markRaw } from 'vue';
import {
  captureDocumentPage,
  animateDocumentPage,
  animateDocumentSidebar,
} from './document-motion.mjs';
import { loadPDFRuntime } from './pdf-runtime.mjs';
import { scheduleAfterPaint, scheduleTaskCleanup } from './document-scheduling.mjs';

export function createDocumentImport({
  session,
  motion,
  renderState,
  preferences,
  translationState,
  feedback,
  annotations,
  activity,
  library,
  shell,
  view,
  actions,
}) {
  let importGeneration = 0;

  async function recoverHighlightedText(document, items) {
    for (const number of new Set(
      items.filter((a) => a.nativeRef && a.kind === 'highlight' && !a.text).map((a) => a.page),
    )) {
      const page = await document.getPage(number),
        viewport = page.getViewport({ scale: 1 }),
        content = await page.getTextContent();
      for (const a of items.filter(
        (a) => a.page === number && a.nativeRef && a.kind === 'highlight' && !a.text,
      ))
        a.text = content.items
          .filter((item) => {
            if (!item.str) return false;
            const [ma, mb, mc, md, e, f] = item.transform,
              base = Math.hypot(ma, mb) || 1,
              vertical = Math.hypot(mc, md) || 1;
            const points = [
              [e, f],
              [e + (ma / base) * item.width, f + (mb / base) * item.width],
              [e + (mc / vertical) * item.height, f + (md / vertical) * item.height],
              [
                e + (ma / base) * item.width + (mc / vertical) * item.height,
                f + (mb / base) * item.width + (md / vertical) * item.height,
              ],
            ].map(([x, y]) => viewport.convertToViewportPoint(x, y));
            const left = Math.min(...points.map((p) => p[0])),
              right = Math.max(...points.map((p) => p[0])),
              top = Math.min(...points.map((p) => p[1])),
              bottom = Math.max(...points.map((p) => p[1]));
            return a.rects.some(
              (r) => right > r.x && left < r.x + r.width && bottom > r.y && top < r.y + r.height,
            );
          })
          .map((item) => item.str)
          .join(' ');
    }
  }

  async function importFile(file, { origin, skipAutoAlign = false } = {}) {
    if (!file) return;
    const { ticket, resumeView, resumeDocumentId, resumeTranslation } = file;
    if (
      shell.testMode &&
      !['A quieter way to read.pdf', 'Portrait and landscape.pdf'].includes(file.name)
    ) {
      feedback.error.value = t('error.testDocumentsDisabled');
      return;
    }
    if (file.size > 200 * 1024 * 1024) {
      feedback.error.value = t('error.PDFTooLarge');
      return;
    }
    if (!ticket && window.previewDocuments?.open) {
      // Picked and dropped files use the same path-based delivery as Finder.
      // Only a pathless PDF in a blank reader needs to be read here.
      const blank = !session.pages.value.length && !session.loading.value;
      const converting = blank && /\.epub$/i.test(file.name || '');
      if (converting) session.loading.value = true;
      try {
        if (await window.previewDocuments.open(file, { pathOnly: blank && !converting })) return;
      } catch (e) {
        if (converting) session.loading.value = false;
        feedback.error.value = e.message;
        return;
      }
    }
    actions.rootActions.invalidateRecentPreviews();
    actions.rootActions.closeSearch();
    actions.kernelSettings.resetKernelIgnore();
    session.documentMotionController?.abort();
    session.documentOpening.value = !!origin && !actions.rootActions.documentMotionReduced();
    motion.referenceReturn.value = null;
    motion.referenceNavigation++;
    await Promise.all([
      actions.rootActions.flushAnnotations(),
      actions.readingPosition.saveReadingView(),
    ]);
    annotations.annotations.value = [];
    shell.showAnnotations.value = true;
    annotations.annotationKey.value = '';
    shell.sidebarMode.value = 'thumbnails';
    shell.documentOutline.value = [];
    shell.selectedAnnotation.value = null;
    activity.performanceRecorder.start(file.size);
    const runtimeReady = ensurePDF();
    session.currentRecentId = null;
    session.lastReadingView = null;
    session.restoringView.value = true;
    shell.selectedParagraph.value = null;
    actions.documentLifecycle.cancel();
    const token = session.epoch;
    const generation = ++importGeneration;
    const release = actions.documentLifecycle.releaseDocument();
    actions.canvasRendering.resetBitmaps();
    renderState.renderMetrics.openedAt = performance.now();
    renderState.renderMetrics.firstPageMs = null;
    session.loading.value = true;
    feedback.error.value = '';
    const previousTasks = session.pages.value
      .map((page) => page.mathDocument?.loadingTask)
      .filter(Boolean);
    session.pages.value = [];
    renderState.pageEls.clear();
    renderState.canvasEls.clear();
    renderState.thumbEls.clear();
    void scheduleTaskCleanup(previousTasks, { afterCommit: nextTick }).catch(() => {});
    try {
      await scheduleAfterPaint(() => {}, { afterCommit: nextTick });
      if (token !== session.epoch) return;
      session.transferQuickLinks = undefined;
      // Desktop deliveries send a ticket. A local File already owns the
      // original bytes, which annotation preparation can leave unchanged.
      let bytes = ticket ? undefined : new Uint8Array(await file.arrayBuffer());
      if (token !== session.epoch) return;
      let imported = { annotations: [], nativeRefs: [] };
      if (window.previewAnnotations?.prepare) {
        const { bytes: prepared, ...metadata } = await window.previewAnnotations.prepare(
          ticket || bytes,
        );
        imported = metadata;
        bytes = prepared ?? bytes;
      } else if (window.previewAnnotations?.clean)
        bytes = await window.previewAnnotations.clean(bytes);
      if (token !== session.epoch) return;
      session.transferQuickLinks = imported.transferQuickLinks;
      activity.performanceRecorder.mark('fileRead');
      await release;
      if (token !== session.epoch) return;
      await session.pdf?.loadingTask.destroy();
      if (token !== session.epoch) return;
      session.pdf = undefined;
      activity.performanceRecorder.beginTransport?.();
      const registered = resumeDocumentId
        ? { id: resumeDocumentId }
        : await actions.backendRequests.api('/api/documents', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/pdf',
              'X-Document-Name': encodeURIComponent(file.name || ''),
            },
            body: bytes,
          });
      if (token !== session.epoch) {
        await actions.backendRequests.api('/api/documents/' + registered.id, { method: 'DELETE' });
        return;
      }
      session.documentId = registered.id;
      activity.performanceRecorder.mark('upload');
      await runtimeReady;
      if (token !== session.epoch) return;
      const task = session.getDocument({ data: bytes });
      bytes = undefined;
      session.pendingPDFTask = task;
      let loaded;
      try {
        loaded = await task.promise;
      } finally {
        if (session.pendingPDFTask === task) session.pendingPDFTask = undefined;
        if ((!loaded || token !== session.epoch) && !task.destroyed)
          void task.destroy().catch(() => {});
      }
      if (token !== session.epoch) return;
      session.pdf = markRaw(loaded);
      // Every opened document lends a few random pages to the TF-IDF corpus.
      actions.tfidfWeighting.record(session.pdf);
      const outlineReady = actions.referenceNavigation.loadOutline(session.pdf, token);
      activity.performanceRecorder.mark('pdfReady');
      activity.performanceRecorder.pages(session.pdf.numPages);
      // Geometry and recent-history/cache I/O are independent. Start page
      // requests now instead of serializing their worker round trips behind
      // native persistence before the first screen can be mounted.
      const geometryDocument = session.pdf;
      const pageGeometryReady = (async () => {
        const list = [];
        for (let first = 1; first <= geometryDocument.numPages; first += 16) {
          const numbers = Array.from(
              { length: Math.min(16, geometryDocument.numPages - first + 1) },
              (_, i) => first + i,
            ),
            batch = await Promise.all(numbers.map((n) => geometryDocument.getPage(n)));
          if (token !== session.epoch) return [];
          for (let i = 0; i < batch.length; i++) {
            const v = batch[i].getViewport({ scale: 1 });
            list.push(
              reactive({
                number: numbers[i],
                width: v.width,
                height: v.height,
                status: 'idle',
                blocks: [],
                cached: false,
                translationModel: '',
                dwell: 0,
              }),
            );
          }
        }
        return list;
      })();
      // Persistence may finish later; attach a rejection observer immediately
      // while the original promise still propagates errors at the await below.
      void pageGeometryReady.catch(() => {});
      // The recent entry carries the document's own reading view, kernel and service.
      let saved, remembered;
      if (window.previewRecents)
        try {
          const result = await window.previewRecents.remember(file, ticket);
          if (token !== session.epoch) return;
          library.recentDocuments.value = result.entries;
          session.currentRecentId = result.recentId;
          saved = result.view;
          remembered = result.translation;
        } catch (error) {
          if (error?.companionLock || error?.code === 'DOCUMENT_LOCKED') {
            if (token === session.epoch) {
              await actions.documentLifecycle.closeDocumentNow().catch(() => {});
              feedback.error.value = error.message || t('reader.documentOpenOnAnotherDevice');
            }
            return;
          }
          if (token === session.epoch) feedback.error.value = t('error.saveRecentHistory');
        }
      // Any cached kernel and language version opens as is; the usual reading-scope
      // logic then translates the pages it lacks. Only an uncached document is new.
      const cachedVersion = resumeDocumentId
        ? null
        : await actions.translationVersions.openCachedVersion(registered.id, token, remembered);
      if (token !== session.epoch) return;
      view.showTranslations.value =
        !!cachedVersion || preferences.documentOpenMode.value === 'translation';
      translationState.translationDeferred.value =
        !cachedVersion && preferences.documentOpenMode.value === 'manual';
      session.title.value = (shell.testMode ? 'TEST — ' : '') + file.name;
      view.active.value = 1;
      const list = await pageGeometryReady;
      if (token !== session.epoch) return;
      activity.performanceRecorder.mark('pageGeometry');
      annotations.annotationKey.value = session.currentRecentId || session.pdf.fingerprints[0];
      try {
        const stored = window.previewAnnotations?.loadState
          ? await window.previewAnnotations.loadState(annotations.annotationKey.value)
          : {
              annotations: window.previewAnnotations
                ? await window.previewAnnotations.load(annotations.annotationKey.value)
                : JSON.parse(
                    localStorage.getItem('annotations:' + annotations.annotationKey.value) || '[]',
                  ),
              nativeRefs: [],
            };
        if (token !== session.epoch) return;
        annotations.annotationNativeRefs.value = [
          ...new Set([...stored.nativeRefs, ...imported.nativeRefs]),
        ];
        annotations.annotations.value = [
          ...stored.annotations,
          ...imported.annotations.filter(
            (a) =>
              !stored.annotations.some((b) => b.id === a.id) &&
              (!a.nativeRef || !stored.nativeRefs.includes(a.nativeRef)),
          ),
        ];
      } catch (e) {
        feedback.error.value = t('annotations.readFailed', { error: e.message });
      }
      if (token !== session.epoch) return;
      await recoverHighlightedText(session.pdf, annotations.annotations.value);
      if (token !== session.epoch) return;
      activity.performanceRecorder.mark('recentHistory');
      await outlineReady;
      if (token !== session.epoch) return;
      session.pages.value = list;
      if (resumeTranslation) await actions.rootActions.restoreServiceMode?.(resumeTranslation);
      await actions.readingPosition.restoreReadingView(
        resumeView ||
          (cachedVersion && saved
            ? { ...saved, showTranslations: true }
            : saved && preferences.documentOpenMode.value === 'manual'
              ? { ...saved, showTranslations: false }
              : saved),
      );
      if (view.showTranslations.value) translationState.translationDeferred.value = false;
      activity.performanceRecorder.mark('restoreView');
      if (token !== session.epoch) return;
      actions.readerViewport.observe();
      actions.thumbnails.observeThumbnails();
      await actions.canvasRendering.renderPages();
      if (token !== session.epoch) return;
      session.restoringView.value = false;
      session.loading.value = false;
      actions.preferencePersistence.saveView();
      actions.translationVersions.rememberDocumentTranslation();
      await nextTick();
      if (origin && !actions.rootActions.documentMotionReduced()) {
        const host = renderState.pageEls.get(view.active.value),
          capture = captureDocumentPage(host);
        if (capture) {
          const controller = new AbortController();
          session.documentMotionController = controller;
          const visibility = host.style.visibility;
          host.style.visibility = 'hidden';
          try {
            await Promise.all([
              animateDocumentPage(capture, origin.rect, capture.rect, {
                opening: true,
                thumbnail: origin.thumbnail,
                signal: controller.signal,
              }),
              animateDocumentSidebar(shell.workspace.value?.querySelector('.sidebar'), {
                opening: true,
                signal: controller.signal,
              }),
            ]);
          } finally {
            session.documentOpening.value = false;
            host.style.visibility = visibility;
            if (session.documentMotionController === controller)
              session.documentMotionController = null;
          }
        }
      }
      if (token !== session.epoch) return;
      session.documentOpening.value = false;
      // Reloads after manual edits bypass defaults; already aligned PDFs stay untouched.
      if (
        !skipAutoAlign &&
        !resumeView &&
        preferences.autoAlignDocumentWidth.value &&
        window.previewDocuments?.editPages &&
        new Set(list.map((p) => Math.round((p.width + Number.EPSILON) * 10))).size > 1
      ) {
        await actions.rootActions.editDocumentPages('align-width');
        return;
      }
      actions.readerScroll.settle();
      if (session.currentRecentId)
        try {
          const id = session.currentRecentId,
            thumbnail = await actions.rootActions.pagePreview(session.pdf);
          if (token !== session.epoch) return;
          if (thumbnail) await window.previewRecents.setThumbnail(id, thumbnail);
        } catch {
          if (token === session.epoch) feedback.error.value = t('error.saveDocumentPreview');
        }
    } catch (e) {
      if (token === session.epoch) {
        feedback.error.value = e.message;
        if (!session.pages.value.length && session.pdf) {
          const task = session.pdf.loadingTask;
          session.pdf = undefined;
          if (!task.destroyed) void task.destroy().catch(() => {});
        }
        await actions.documentLifecycle.releaseDocument();
        if (token === session.epoch) await window.previewDocuments?.closed();
      }
    } finally {
      if (generation === importGeneration) {
        session.documentOpening.value = false;
        session.restoringView.value = false;
        session.loading.value = false;
      }
      if (token === session.epoch) actions.readingPosition.scheduleReadingSave();
    }
  }

  async function sample() {
    const token = session.epoch,
      r = await fetch('/sample.pdf'),
      data = await r.arrayBuffer();
    if (token !== session.epoch) return;
    await importFile(new File([data], 'A quieter way to read.pdf', { type: 'application/pdf' }));
  }

  async function ensurePDF() {
    if (!session.getDocument) {
      const runtime = await loadPDFRuntime();
      session.pdfWorker ??= new runtime.PDFWorker({ name: 'PDFMathReader' });
      session.getDocument = (source) =>
        runtime.getDocument({ ...source, worker: session.pdfWorker });
    }
  }
  return { recoverHighlightedText, importFile, sample, ensurePDF };
}
