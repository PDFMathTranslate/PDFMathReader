import { applicationPath } from '../runtime/node/application-paths.mjs';
import { registerChatGPTAccountRoutes } from './http/chatgpt-account-routes.mjs';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDocumentCache } from './documents/document-cache.mjs';
import { createDocumentStore, isDocumentId, MAX_DOCUMENT_BYTES } from './documents/documents.mjs';
import { createCompanionDocumentStore } from './documents/companion-document-store.mjs';
import { createLayoutExtraction } from './documents/layout-extraction.mjs';
import { extractTextWithPositionsAsync, prewarmPdfJs } from './documents/pdf-extractor.mjs';
import { createPerformanceTracker } from './diagnostics/performance.mjs';
import { createDeveloperDiagnostics } from './diagnostics/developer-diagnostics.mjs';
import {
  createDeveloperTests,
  developerMockCompletion,
  developerTestSecretValues,
  DEVELOPER_TEST_TIMEOUT_MS,
} from './diagnostics/developer-tests.mjs';
import {
  createRecentDebugLogs,
  isRecentDebugLogEngine,
  mergeRecentDebugLogEvents,
} from './diagnostics/recent-debug-logs.mjs';
import { createCacheManager } from './cache/cache-management.mjs';
import { createEngines, createLimiter } from './kernels/engines.mjs';
import { createLocalTranslation } from './platform/macos/local-translation.mjs';
import { createTranslationRuntime } from './translation/provider-runtime.mjs';
import { createTranslationVersions } from './translation/translation-versions.mjs';
import { isProviderPortOpen } from './http/provider-port.mjs';
import {
  registerAccessMiddleware,
  registerDiagnosticMiddleware,
  registerErrorMiddleware,
  registerPerformanceMiddleware,
  registerProcessingMiddleware,
} from './http/middleware.mjs';
import { registerProxyRoutes } from './http/proxy-routes.mjs';
import { registerCacheRoutes } from './http/cache-routes.mjs';
import { registerTermCorpusRoutes } from './http/term-corpus-routes.mjs';
import { createTermCorpus } from './documents/term-corpus.mjs';
import { registerFontRoutes } from './http/font-routes.mjs';
import { createInstalledFonts } from './fonts/installed-fonts.mjs';
import {
  registerDeveloperRoutes,
  registerProviderPortRoute,
  registerStatusRoutes,
} from './http/diagnostic-routes.mjs';
import { registerDocumentRoutes } from './http/document-routes.mjs';
import { registerKernelRoutes } from './http/kernel-routes.mjs';
import { registerCompanionRoutes } from './http/companion-routes.mjs';
import { registerTranslationRoutes } from './http/translation-routes.mjs';
import { registerFormulaOcrRoutes } from './http/formula-ocr-routes.mjs';
import { registerProviderModelRoutes } from './http/provider-model-routes.mjs';
import { registerReaderTaskRoutes } from './http/reader-task-routes.mjs';
import { createFormulaOcrService } from './formula/formula-ocr-service.mjs';
import { createReaderTasks } from './translation/reader-tasks.mjs';
import { createAdaptiveLimits } from './translation/adaptive-limits.mjs';

export async function startServer({
  port = 5173,
  development = true,
  cacheDir = resolve('.cache/translations'),
  cacheLimitMB = null,
  token,
  diagnostics = false,
  kernelDiagnostic,
  kernelTiming,
  pythonResourcesPath,
  providerFetch = globalThis.fetch,
  chatGPTSubscription,
  // The NSH app's account actions (`nsh/backend/chatgpt-account.mjs`); Electron uses IPC.
  chatGPTAccount,
  localTranslationImpl,
  enginesRoot = join(cacheDir, '..', 'engines'),
  runtimeHomeRoot = enginesRoot,
  uvCacheDir,
  appVersion = 'development',
  findUvImpl,
  execImpl,
  getApiKey = () => process.env.OPENAI_API_KEY,
  keyStatus = () => ({ keySource: process.env.OPENAI_API_KEY ? 'environment' : 'none' }),
  getCompanionTranslationSettings,
  // { port, token, host }: also serve the companion kernel API for iPhone and
  // iPad on the local network. Only the dedicated companion backend sets this.
  companion,
  // The NSH app's own routes, behind the same token (`nsh/backend/serve.mjs`).
  registerRoutes,
} = {}) {
  const app = express();
  const developerDiagnostics = createDeveloperDiagnostics({
    secrets: () => {
      try {
        return [getApiKey?.()];
      } catch {
        return [];
      }
    },
  });
  const recentDebugLogs = createRecentDebugLogs({
    redact: (value, options) => developerDiagnostics.redact(value, options),
  });
  const recentLogs = {
    isEngine: isRecentDebugLogEngine,
    snapshot: (engine) => recentDebugLogs.snapshot(engine),
    merge: (groups) => mergeRecentDebugLogEvents(groups),
    begin: (engine) => recentDebugLogs.begin(engine),
  };
  const sessionId = randomBytes(16).toString('hex');
  let origin;
  let engines;
  let readerTasks;
  const localTranslator =
    localTranslationImpl ||
    createLocalTranslation({
      resourcesPath: pythonResourcesPath,
      cacheRoot: join(cacheDir, '..', 'native'),
      onProcess: (child, file) =>
        engines?.observeProcess(child, file, {
          kernel: 'apple-local',
          name: 'Apple Translation',
          args: [],
        }),
    });
  const formulaOcr = createFormulaOcrService({
    cacheDir: join(cacheDir, '..', 'models'),
  });
  const documents = createDocumentStore();
  const documentCache = createDocumentCache(cacheDir);
  const translationVersions = createTranslationVersions({ directory: cacheDir, documentCache });
  const providerLimiter = createLimiter(4, { label: 'provider' });
  const adaptiveLimits = createAdaptiveLimits();
  const pageLimiter = createLimiter(2, { label: 'kernel-pages' });
  const proxyJobs = new Map();
  const kernelReports = [];
  const nextRequestId = { value: 0 };
  const nextDiagnosticRequestId = { value: 0 };
  engines = createEngines({
    root: enginesRoot,
    runtimeHomeRoot,
    uvCacheDir,
    appVersion,
    cacheDir: join(cacheDir, 'math'),
    onDiagnostic: (message) => kernelDiagnostic?.(developerDiagnostics.redact(message)),
    onKernelEvent: (event) => {
      const diagnosticEvent = developerDiagnostics.record(event);
      recentDebugLogs.record(event, { diagnosticEvent });
    },
    pythonResourcesPath,
    findUvImpl,
    execImpl,
  });
  const providerRuntime = createTranslationRuntime({
    engines,
    localTranslator,
    providerFetch,
    chatGPTSubscription,
    cacheDirectory: join(cacheDir, 'text'),
    appVersion,
    getApiKey,
    getCompanionTranslationSettings,
    sessionId,
    developerMockCompletion,
  });
  const performanceTracker = createPerformanceTracker({ uploadStats: documents.stats });
  const layoutEntries = new Map();
  const layoutExtraction = createLayoutExtraction({
    extractor: extractTextWithPositionsAsync,
    onNativeExtraction: (elapsed) => performanceTracker.recordNativeExtraction(elapsed),
    now: () => performanceTracker.now(),
  });
  readerTasks = createReaderTasks({
    documents,
    origin: () => origin,
    token,
    tempRoot: join(cacheDir, '..', 'reader-tasks'),
  });
  const cacheManager = createCacheManager({
    directory: cacheDir,
    documentCache,
    translationVersions,
    limitMB: cacheLimitMB,
    isBusy: () =>
      proxyJobs.size > 0 ||
      providerLimiter.snapshot().tasks.length > 0 ||
      adaptiveLimits.snapshots().some((snapshot) => snapshot.tasks.length > 0) ||
      pageLimiter.snapshot().tasks.length > 0 ||
      (engines.tasks?.().length || 0) > 0 ||
      (readerTasks?.active?.() || 0) > 0,
  });
  await cacheManager.start({ deferSweep: true });
  const developerTests = createDeveloperTests({
    engines,
    layoutExtraction,
    providerFor: providerRuntime.providerFor,
    complete: providerRuntime.complete,
    limiter: providerLimiter,
    pageLimiter,
    proxyJobs,
    proxyUrl: () => `${origin}/kernel-proxy/v1`,
  });
  const diagnosticQueues = () => [
    pageLimiter.snapshot(),
    providerLimiter.snapshot(),
    ...adaptiveLimits.snapshots(),
  ];
  const diagnosticTasks = () => {
    const tasks = [...(engines.tasks?.() || [])];
    for (const queue of diagnosticQueues()) tasks.push(...queue.tasks);
    tasks.push(...readerTasks.tasks());
    for (const job of proxyJobs.values())
      tasks.push({
        id: job.id,
        label: 'Translation request',
        kind: 'translation-request',
        kernel: job.kernel,
        state: job.state || 'running',
        page: job.page,
        language: job.language,
      });
    return tasks;
  };

  registerDiagnosticMiddleware(app, {
    developerDiagnostics,
    proxyJobs,
    token,
    nextRequestId: nextDiagnosticRequestId,
  });
  registerProxyRoutes(app, {
    limiter: providerLimiter,
    proxyJobs,
    localTranslator,
    providerClient: providerRuntime.providerClient,
  });
  registerAccessMiddleware(app, { token, origin: () => origin, development });
  registerProcessingMiddleware(app);
  registerPerformanceMiddleware(app, performanceTracker);
  registerProviderModelRoutes(app, { providerFetch, getApiKey });
  if (chatGPTAccount) registerChatGPTAccountRoutes(app, chatGPTAccount);

  registerFormulaOcrRoutes(app, { service: formulaOcr });
  registerProviderPortRoute(app, isProviderPortOpen);
  registerCacheRoutes(app, { cacheManager });
  // Kept beside the translation cache, not in it, so cache limits never evict it.
  registerTermCorpusRoutes(app, {
    termCorpus: createTermCorpus({ directory: join(cacheDir, '..', 'term-corpus') }),
  });
  registerFontRoutes(app, { installedFonts: createInstalledFonts() });
  registerDeveloperRoutes(app, {
    developerDiagnostics,
    recentDebugLogs: recentLogs,
    engines,
    cacheManager,
    developerTests,
    developerTestSecretValues,
    developerTestTimeoutMs: DEVELOPER_TEST_TIMEOUT_MS,
    diagnosticTasks,
    diagnosticQueues,
  });
  const { documentRequest } = registerDocumentRoutes(app, {
    documents,
    isDocumentId,
    documentCache,
    layoutEntries,
    layoutExtraction,
    performanceTracker,
    cacheManager,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    translationVersions,
    onDocumentDelete: (id) => readerTasks.cancelForDocument(id),
    onDocumentOpen: () => void prewarmPdfJs(),
  });
  registerKernelRoutes(app, {
    engines,
    cacheManager,
    documentCache,
    documentRequest,
    translationVersions,
    limiter: providerLimiter,
    pageLimiter,
    proxyJobs,
    origin: () => origin,
    kernelReports,
    kernelTiming,
    recentDebugLogs,
    providerRuntime,
    maxDocumentBytes: MAX_DOCUMENT_BYTES,
    nextRequestId,
  });
  registerStatusRoutes(app, {
    kernelReports,
    performanceTracker,
    diagnostics,
    documents,
    sessionId,
    getApiKey,
    keyStatus,
  });
  registerTranslationRoutes(app, {
    limiter: providerLimiter,
    cacheManager,
    cacheDir,
    documentCache,
    documents,
    providerRuntime,
    getApiKey,
    translationVersions,
    adaptiveLimits,
  });
  registerReaderTaskRoutes(app, { readerTasks });
  registerRoutes?.(app);

  registerErrorMiddleware(app);
  let vite;
  if (development) {
    const { createServer } = await import('vite');
    vite = await createServer({
      server: { middlewareMode: true, hmr: { host: '127.0.0.1' } },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use((_req, res, next) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'",
      );
      next();
    });
    app.use(express.static(applicationPath('dist')));
  }
  const server = await new Promise((accept, reject) => {
    const listener = app.listen(port, '127.0.0.1', () => accept(listener));
    listener.on('error', reject);
  });
  origin = `http://127.0.0.1:${server.address().port}`;
  let companionServer;
  let companionRoutes;
  let companionDocuments;
  if (companion?.token) {
    const companionApp = express();
    companionApp.disable('x-powered-by');
    try {
      if (companion.documents)
        companionDocuments = await createCompanionDocumentStore({
          ...companion.documents,
          maxDocumentBytes: MAX_DOCUMENT_BYTES,
        });
      if (companion.desktopClaims !== undefined) {
        if (!Array.isArray(companion.desktopClaims))
          throw Error('Invalid companion desktop claims.');
        if (companion.desktopClaims.length && !companionDocuments)
          throw Error('Companion desktop claims require document storage.');
        for (const claim of companion.desktopClaims) {
          if (!claim || typeof claim !== 'object') throw Error('Invalid companion desktop claim.');
          await companionDocuments?.claimDesktop(
            claim.id,
            claim.sessionID,
            claim.deviceName || 'This Mac',
          );
        }
      }
      companionRoutes = registerCompanionRoutes(companionApp, {
        token: companion.token,
        engines,
        providerRuntime,
        pageLimiter,
        proxyJobs,
        origin: () => origin,
        appVersion,
        maxDocumentBytes: MAX_DOCUMENT_BYTES,
        computer: companion.computer,
        documents: companionDocuments,
      });
      companionApp.use((_req, res) => res.status(404).json({ error: 'Not found' }));
      const listenCompanion = (host) =>
        new Promise((accept, reject) => {
          const listener = companionApp.listen(companion.port ?? 8891, host);
          listener.once('listening', () => accept(listener));
          listener.once('error', reject);
        });
      const host = companion.host || '::';
      try {
        companionServer = await listenCompanion(host);
      } catch (error) {
        if (host !== '::' || !['EAFNOSUPPORT', 'EADDRNOTAVAIL', 'EINVAL'].includes(error?.code))
          throw error;
        companionServer = await listenCompanion('0.0.0.0');
      }
    } catch (error) {
      if (companionServer) await new Promise((resolve) => companionServer.close(resolve));
      companionRoutes?.cancelAll();
      await readerTasks.close();
      server.closeAllConnections();
      await companionDocuments?.flush?.();
      await engines.close();
      await new Promise((r) => server.close(r));
      await vite?.close();
      await cacheManager.close();
      throw error;
    }
  }
  const cacheReady = cacheManager.sweep();
  cacheReady.catch(() => {});
  let closed = false;
  return {
    origin,
    companionPort: companionServer?.address().port,
    companionConnections: () => companionRoutes?.connections() || [],
    ready: cacheReady,
    documentStats: documents.stats,
    close: async () => {
      if (closed) return;
      closed = true;
      if (companionServer) await new Promise((resolve) => companionServer.close(resolve));
      companionRoutes?.cancelAll();
      await readerTasks.close();
      await companionDocuments?.flush?.();
      for (const entry of layoutEntries.values()) layoutExtraction.cleanup(entry);
      layoutEntries.clear();
      documents.clear();
      server.closeAllConnections();
      await formulaOcr.dispose();
      await engines.close();
      await localTranslator.close?.();
      await new Promise((r) => server.close(r));
      await vite?.close();
      let cacheError;
      try {
        await cacheReady;
      } catch (error) {
        cacheError = error;
      }
      await cacheManager.close();
      if (cacheError) throw cacheError;
    },
  };
}
