import { stagePDF } from '../services/documents.mjs';

export function registerDocumentIPC({
  handle,
  handoff,
  trustedWindow,
  registry,
  annotations,
  documentSession,
  rememberClosedTab,
  readSystemPDF,
  claimCompanionPath,
  releaseCompanionDocument,
  companionOwnership,
  flushCompanionPersistence,
}) {
  handle('documents:next', async (event) => {
    const target = trustedWindow(event);
    const state = registry.stateFor(target);
    state.closedTabRemembered = false;
    const document = state.documents.shift();
    if (!document) return null;
    if (typeof document !== 'string') {
      const path = document.ticket && state.tickets.get(document.ticket);
      return stagePDF(state, path, document);
    }
    try {
      await claimCompanionPath?.(document, target);
      const loaded = await readSystemPDF(document);
      return stagePDF(state, document, loaded);
    } catch {
      await releaseCompanionDocument?.(target, companionOwnership?.(target)).catch(() => {});
      state.documentIdentity = null;
      state.performance.hasDocument = false;
      return {
        error: /\.epub$/i.test(document)
          ? 'Could not open this EPUB. It may be damaged, DRM-protected or larger than 200 MB.'
          : 'Could not open this PDF. Check file access and the 200 MB limit.',
      };
    }
  });
  async function replaceDocument(event, value, edit) {
    const target = trustedWindow(event);
    const state = registry.stateFor(target);
    const source = registry.annotationSourceForWindow(state, value?.key);
    const result = await edit(value, source);
    if (!result.bytes) return result;
    // The edit may have finished after the user closed this document.
    if (source !== state.unkeyedAnnotationSource) return null;
    return stagePDF(state, source?.path, result);
  }
  handle('documents:editPages', (event, value) =>
    replaceDocument(event, value, annotations.editPages),
  );
  handle('documents:undoPageEdit', (event, value) =>
    replaceDocument(event, value, annotations.undoPageEdit),
  );
  handle('documents:copyPages', (event, value) => {
    const state = registry.stateFor(trustedWindow(event));
    return annotations.copyPages(value, registry.annotationSourceForWindow(state, value?.key));
  });
  handle('documents:pageClipboard', (event) => {
    trustedWindow(event);
    return annotations.pageClipboardInfo();
  });
  handle('documents:closed', async (event) => {
    const target = trustedWindow(event);
    const state = registry.stateFor(target);
    const ownership = companionOwnership?.(target);
    // A document without a path has no identity, and its performance record has already ended.
    const hadDocument = !!(
      state.documentIdentity ||
      state.unkeyedAnnotationSource ||
      state.performance.hasDocument ||
      state.documents.length
    );
    await rememberClosedTab?.(target);
    state.unkeyedAnnotationSource = null;
    state.annotationSources.clear();
    for (const ticket of state.tickets.keys())
      if (!state.documents.some((document) => document.ticket === ticket))
        state.tickets.delete(ticket);
    state.documentIdentity = null;
    delete state.handoffPage;
    handoff?.refresh();
    // The start page is reusable as soon as the document closes. Diagnostic
    // snapshots may still finish asynchronously and do not own this state.
    state.performance.hasDocument = false;
    const closeWindow =
      hadDocument &&
      [...registry.windows].some(
        ([other, candidate]) =>
          other !== target &&
          !other.isDestroyed() &&
          !candidate.settingsOwner &&
          !candidate.closing &&
          (candidate.documentIdentity ||
            candidate.performance.hasDocument ||
            candidate.documents.length),
      );
    await documentSession.close(target.id);
    await flushCompanionPersistence?.();
    await releaseCompanionDocument?.(target, ownership);
    // Let the renderer finish releasing its document before closing its window.
    return { closeWindow };
  });
  handle('documents:view', async (event, view) => {
    const target = trustedWindow(event);
    await documentSession.update(target.id, view);
    registry.stateFor(target).handoffPage = view.page;
    handoff?.refresh();
    return true;
  });
}
