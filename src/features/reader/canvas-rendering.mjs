import { renderPixelRatio, scrollPixelRatio, renderFrame } from './render-resolution.mjs';
import { snapshot, revealPDF } from '../../ui/motion/text-reveal.mjs';
import { nextTick } from 'vue';
import { animateParagraphGaps } from './paragraph-gap-motion.mjs';
import { bionicRenderOptions, mergeGlyphPlans } from './bionic-rendering.mjs';
import { normalizeBionicReading } from '../translation/bionic-reading.mjs';

// A visible page left empty after a pass is painted again, a few times and with a growing pause.
const PAINT_RETRIES = 3;
const PAINT_RETRY_MS = 200;
const MAX_CACHED_PAGES = 24;
// Allow quick backtracking through scans, then shed cold images when reading pauses.
const ACTIVE_IMAGE_BYTES = 192 * 1024 * 1024;
const IDLE_IMAGE_BYTES = 96 * 1024 * 1024;
const IMAGE_TRIM_DELAY_MS = 1500;
const RECENT_READING_PAGES = 10;

// Count only page-local images that PDFPageProxy.cleanup() can actually release.
// Shared fonts and images belong to the document, not to each page using them.
function decodedImageBytes(page) {
  if (!page?.objs?.[Symbol.iterator]) return 0;
  let bytes = 0;
  for (const [, image] of page.objs)
    bytes += image?.bitmap
      ? image.bitmap.width * image.bitmap.height * 4
      : image?.data?.byteLength || 0;
  return bytes;
}

export function createCanvasRendering({
  renderState,
  session,
  motion,
  preferences,
  view,
  activity,
  actions,
  watermarkRemoval,
  tfidfWeighting,
  fontSubstitution,
  translationCover,
}) {
  let paintRetryTimer, imageTrimTimer;
  let bitmapEpoch = 0;
  let trackedPages = new WeakMap();
  const renderedPages = new Set();
  const recentlyActive = new Set();

  function trimPageCache(idle = false) {
    clearTimeout(imageTrimTimer);
    const budget = idle ? IDLE_IMAGE_BYTES : ACTIVE_IMAGE_BYTES;
    let bytes = 0;
    for (const entry of renderedPages) {
      // A cancelled render may have finished decoding after its promise settled.
      if (idle) entry.bytes = decodedImageBytes(entry.page.deref());
      bytes += entry.bytes;
    }
    if (!idle && bytes > IDLE_IMAGE_BYTES)
      imageTrimTimer = setTimeout(() => trimPageCache(true), IMAGE_TRIM_DELAY_MS);
    if (renderedPages.size <= MAX_CACHED_PAGES && bytes <= budget) return;
    // Keep the pages on screen ready for immediate zoom and selection. Evicting
    // decoded data never touches the displayed or prefetched canvas pixels.
    const visible = new Set();
    for (const number of renderState.visiblePages) {
      const canvas = renderState.canvasEls.get(number);
      visible.add(renderState.canvasCache.get(canvas)?.page);
    }
    // Under image pressure, prefer pages the reader visited over speculative
    // renders and thumbnails. Preserve LRU order within each group.
    const candidates = [...renderedPages];
    if (bytes > budget)
      candidates.sort((a, b) => Number(recentlyActive.has(a)) - Number(recentlyActive.has(b)));
    for (const entry of candidates) {
      if (renderedPages.size <= MAX_CACHED_PAGES && bytes <= budget) break;
      const page = entry.page.deref();
      if (entry.draws || (page && visible.has(page))) continue;
      if (page && !entry.bytes && renderedPages.size <= MAX_CACHED_PAGES) continue;
      renderedPages.delete(entry);
      recentlyActive.delete(entry);
      bytes -= entry.bytes;
      if (page) {
        trackedPages.delete(page);
        page.cleanup?.();
      }
    }
  }

  function suspendRendering() {
    ++bitmapEpoch;
    ++renderState.renderEpoch;
    ++renderState.thumbnailEpoch;
    clearTimeout(paintRetryTimer);
    renderState.pageTasks.forEach((task) => task.cancel());
    renderState.pageTasks.clear();
    renderState.revealControllers.forEach((controller) => controller.abort());
    renderState.revealControllers.clear();
    // Keep the displayed frame briefly for quick switches, but drop duplicate
    // prefetch bitmaps immediately in every inactive reader.
    renderState.bitmapFrames.clear();
  }

  function releaseCanvas(canvas) {
    if (!canvas) return;
    canvas.paragraphGapCleanup?.();
    canvas.paragraphGapState = null;
    renderState.pageTasks.get(canvas)?.cancel();
    renderState.pageTasks.delete(canvas);
    renderState.canvasCache.delete(canvas);
    canvas.width = canvas.height = 0;
  }

  function resetBitmaps() {
    suspendRendering();
    clearTimeout(imageTrimTimer);
    // Page cleanup drops PDF.js operator lists and decoded images without
    // closing the document. PDF.js defers it while a render is still settling.
    for (const entry of renderedPages) entry.page.deref()?.cleanup?.();
    renderedPages.clear();
    recentlyActive.clear();
    trackedPages = new WeakMap();
    // Bitmap eviction must retain the mounted sidebar window so foreground
    // resume can repaint it even when its scroll position has not changed.
    for (const canvas of [...renderState.canvasEls.values(), ...renderState.thumbEls.values()])
      releaseCanvas(canvas);
    renderState.renderWindow.value = new Set();
  }

  function bindPage(number, el) {
    if (el) renderState.pageEls.set(number, el);
    else renderState.pageEls.delete(number);
  }

  function bindCanvas(number, el) {
    const old = renderState.canvasEls.get(number);
    if (old && old !== el) releaseCanvas(old);
    if (el) renderState.canvasEls.set(number, el);
    else renderState.canvasEls.delete(number);
  }

  function displayPDFPage(page, translated) {
    const document = (translated && page.mathDocument) || page.sourceDocument;
    return document ? document.getPage(1) : session.pdf.getPage(page.number);
  }

  function mathSource(number, translated) {
    return displayPDFPage(
      actions.rootActions.displayedPage(session.pages.value[number - 1]),
      translated,
    );
  }

  function nativeSource(number, b) {
    return {
      canvas: renderState.canvasEls.get(number),
      page: mathSource(number, false),
      scale: view.zoom.value,
      origin: { x: b.x * view.zoom.value - 3, y: b.y * view.zoom.value - 3 },
      boxes: [
        {
          x: b.x * view.zoom.value,
          y: b.y * view.zoom.value,
          width: b.width * view.zoom.value,
          height: Math.max(b.height, b.fontSize * 1.1) * view.zoom.value,
        },
      ],
    };
  }

  function bionicOnlyKey(number, translated, normalized) {
    if (!number || (translated && preferences?.bionicOriginalOnly?.value !== false)) return '';
    const { mode, fixedLength } =
      normalized ||
      normalizeBionicReading({
        mode: preferences?.bionicReading?.value,
        fixedLength: preferences?.bionicFixedLength?.value,
      });
    return mode === 'off' ? '' : `bionic:${mode}:${fixedLength}`;
  }

  // Key of every glyph weighting on a page: bionic reading, and TF-IDF weighting
  // that only original pages receive.
  function bionicPreferenceKey(number, translated, normalized) {
    const tfidf = number && !translated && tfidfWeighting?.enabled() ? 'tfidf' : '';
    return [bionicOnlyKey(number, translated, normalized), tfidf].filter(Boolean).join('+');
  }

  function presentFrame(canvas, frame, page, scale, dpr, geometry = frame.pdfFrame) {
    if (
      canvas.closest('.page') &&
      renderState.visiblePages.has(Number(canvas.parentElement.dataset.page))
    )
      activity.performanceRecorder.painted();
    if (canvas.closest('.page')) {
      renderState.renderMetrics.pageFrames++;
      if (
        renderState.renderMetrics.firstPageMs === null &&
        renderState.visiblePages.has(Number(canvas.parentElement.dataset.page))
      )
        renderState.renderMetrics.firstPageMs =
          performance.now() - renderState.renderMetrics.openedAt;
    } else renderState.renderMetrics.thumbnailFrames++;
    if (canvas.closest('.page')) {
      let bytes =
        [...renderState.canvasEls.values()].reduce((n, c) => n + c.width * c.height * 4, 0) -
        canvas.width * canvas.height * 4 +
        frame.width * frame.height * 4;
      const candidates = [...renderState.canvasEls]
        .filter(([n, c]) => c !== canvas && !renderState.visiblePages.has(n))
        .sort(([a], [b]) => Math.abs(b - view.active.value) - Math.abs(a - view.active.value));
      for (const [, other] of candidates) {
        if (bytes <= 64 * 1024 * 1024) break;
        bytes -= other.width * other.height * 4;
        releaseCanvas(other);
      }
    }
    canvas.paragraphGapCleanup?.();
    const number = Number(canvas.closest('.page')?.dataset.page);
    const source = number && session.pages.value[number - 1];
    const displayed = source && actions.rootActions.displayedPage(source);
    const gapState = displayed && {
      source,
      cuts: displayed.paragraphCompaction,
      height: source.height,
      scale,
    };
    const previousGap = canvas.paragraphGapState;
    if (canvas.width !== frame.width) canvas.width = frame.width;
    if (canvas.height !== frame.height) canvas.height = frame.height;
    const context = canvas.getContext('2d');
    // A full-frame copy replaces transparent pixels too; avoid clearing the
    // same large backing store immediately before overwriting all its pixels.
    const composite = context.globalCompositeOperation;
    context.globalCompositeOperation = 'copy';
    context.drawImage(frame, 0, 0);
    context.globalCompositeOperation = composite;
    canvas.pdfFrame = geometry;
    if (canvas.closest('.page')) {
      // Percentages also let the existing pinch preview follow the page size.
      canvas.style.setProperty(
        'width',
        (geometry.width / geometry.fullWidth) * 100 + '%',
        'important',
      );
      // The page height may change before its replacement bitmap is ready.
      // Derive height from this frame's aspect ratio, never stretch an old full
      // page into the compacted page's shorter container.
      canvas.style.setProperty('height', 'auto', 'important');
      canvas.style.aspectRatio = geometry.width + ' / ' + geometry.height;
      canvas.style.position = 'absolute';
      canvas.style.left = (geometry.x / geometry.fullWidth) * 100 + '%';
      canvas.style.top = `calc(var(--page-zoom, ${scale}) * ${geometry.y / scale}px)`;
    } else {
      canvas.style.width = frame.width / dpr + 'px';
      canvas.style.height = frame.height / dpr + 'px';
    }
    const cropKey = geometry.x + ':' + geometry.y + ':' + geometry.width + ':' + geometry.height;
    renderState.canvasCache.set(canvas, {
      page,
      scale,
      dpr,
      geometry,
      cropKey,
      filter: frame.pdfFilter || '',
      bionicKey: frame.pdfBionicKey || '',
    });
    canvas.paragraphGapState = gapState;
    if (gapState && previousGap?.source === source)
      animateParagraphGaps(canvas, previousGap, gapState, scale, geometry);
    canvas.dispatchEvent(new CustomEvent('pdf-frame-presented', { bubbles: true }));
    renderState.renderMetrics.peakResidentBytes = Math.max(
      renderState.renderMetrics.peakResidentBytes,
      [...renderState.canvasEls.values(), ...renderState.thumbEls.values()].reduce(
        (n, c) => n + c.width * c.height * 4,
        0,
      ),
    );
  }

  async function draw(page, canvas, scale, preview = false, translated = false) {
    if (!activity.foreground.value || !canvas || !canvas.isConnected) return false;
    const number = Number(canvas.closest('.page')?.dataset.page);
    if (number && !renderState.renderWindow.value.has(number)) return false;
    // The reader and its thumbnail can use the same page concurrently, even
    // before async glyph and cover preparation creates a PDF.js render task.
    let entry = trackedPages.get(page);
    if (!entry) {
      entry = { page: new WeakRef(page), bytes: 0, draws: 0 };
      trackedPages.set(page, entry);
    }
    renderedPages.delete(entry);
    renderedPages.add(entry);
    if (number === view.active.value) {
      recentlyActive.delete(entry);
      recentlyActive.add(entry);
      if (recentlyActive.size > RECENT_READING_PAGES)
        recentlyActive.delete(recentlyActive.values().next().value);
    }
    entry.draws++;
    try {
      if (renderedPages.size > MAX_CACHED_PAGES) trimPageCache();
      return await drawFrame(page, canvas, number, scale, preview, translated);
    } finally {
      entry.draws--;
      if (!entry.draws && trackedPages.get(page) === entry) {
        entry.bytes = decodedImageBytes(page);
        trimPageCache();
      }
    }
  }

  async function drawFrame(page, canvas, number, scale, preview, translated) {
    const epoch = bitmapEpoch;
    const currentDraw = () =>
      epoch === bitmapEpoch && activity.foreground.value && canvas.isConnected;
    const isVisiblePage = () => Number.isFinite(number) && renderState.visiblePages.has(number);
    const normalizedBionic = normalizeBionicReading({
        mode: preferences?.bionicReading?.value,
        fixedLength: preferences?.bionicFixedLength?.value,
      }),
      plannedBionicKey = bionicPreferenceKey(number, translated, normalizedBionic);
    // Pages with a watermark to hide or weighted (bionic or TF-IDF) glyphs are
    // drawn, and cached, apart from the plain page. Thumbnails stay unmodified.
    const removal = watermarkRemoval?.enabled() ? await watermarkRemoval.renderOptions(page) : null;
    if (!currentDraw()) return false;
    const coverSource =
      number && translated && translationCover?.enabled() && session.pages.value[number - 1];
    const cover = coverSource
      ? await translationCover.renderOptions(
          page,
          actions.rootActions.displayedPage(coverSource).blocks,
        )
      : null;
    if (!currentDraw()) return false;
    const plannedBionicOnly = bionicOnlyKey(number, translated, normalizedBionic),
      plannedTfidf = plannedBionicKey.endsWith('tfidf');
    const bionic = plannedBionicOnly
      ? await bionicRenderOptions(page, {
          mode: normalizedBionic.mode,
          fixedLength: normalizedBionic.fixedLength,
        })
      : { key: '', render: {} };
    const tfidf = plannedTfidf ? await tfidfWeighting.renderOptions(page) : null;
    if (!currentDraw()) return false;
    // Local fonts replace the shown document's text faces, never a thumbnail's.
    const fonts = number ? fontSubstitution?.renderOptions(translated) : null;
    const filter = [removal?.key, fonts?.key, cover?.key].filter(Boolean).join('+'),
      bionicKey = [bionic?.key, tfidf?.key].filter(Boolean).join('+'),
      glyphs = mergeGlyphPlans(bionic?.render?.bionicGlyphs, tfidf?.plan);
    if (
      (number && !renderState.renderWindow.value.has(number)) ||
      bionicKey !== plannedBionicKey ||
      bionicPreferenceKey(number, translated) !== plannedBionicKey
    )
      return false;
    const base = page.getViewport({ scale }),
      geometry = renderFrame(
        base.width,
        base.height,
        number ? view.pageCrop.value : undefined,
        number ? actions.rootActions.displayedPage(session.pages.value[number - 1]) : undefined,
      ),
      cropKey = geometry.x + ':' + geometry.y + ':' + geometry.width + ':' + geometry.height,
      dpr = preview
        ? scrollPixelRatio(geometry.width, geometry.height, devicePixelRatio)
        : renderPixelRatio(
            geometry.width,
            geometry.height,
            devicePixelRatio,
            !!number && renderState.visiblePages.has(number),
          ),
      cached = renderState.canvasCache.get(canvas),
      current = renderState.pageTasks.get(canvas);
    if (
      cached?.page === page &&
      // An emptied canvas must repaint even though its cache entry survived.
      canvas.width &&
      cached.scale === scale &&
      cached.dpr >= dpr &&
      cached.cropKey === cropKey &&
      cached.filter === filter &&
      cached.bionicKey === bionicKey
    ) {
      if (current) {
        renderState.pageTasks.delete(canvas);
        current.cancel();
      }
      return true;
    }
    if (
      current?.previewPage === page &&
      current.previewScale === scale &&
      current.previewDpr >= dpr &&
      current.previewCrop === cropKey &&
      current.previewFilter === filter &&
      current.previewBionicKey === bionicKey
    )
      return current.previewResult;
    if (current) {
      renderState.pageTasks.delete(canvas);
      current.cancel();
    }
    if (!renderState.bitmapIds.has(page)) renderState.bitmapIds.set(page, ++renderState.bitmapId);
    const frameKey = (ratio) =>
        renderState.bitmapIds.get(page) +
        ':' +
        scale +
        ':' +
        ratio +
        ':' +
        cropKey +
        ':' +
        filter +
        ':' +
        bionicKey,
      key = frameKey(dpr),
      // A settled page's sharper frame also serves its scroll previews, and
      // replaces the preview frame in the cache once it is drawn.
      previewDpr = scrollPixelRatio(geometry.width, geometry.height, devicePixelRatio),
      sharpDpr = number
        ? renderPixelRatio(geometry.width, geometry.height, devicePixelRatio, true)
        : dpr,
      sharp = sharpDpr > dpr && renderState.bitmapFrames.get(frameKey(sharpDpr)),
      reusable = sharp || renderState.bitmapFrames.get(key),
      reusableKey = sharp ? frameKey(sharpDpr) : key;
    if (reusable) {
      renderState.renderMetrics.cacheHits++;
      const visible = isVisiblePage();
      if (!number || visible) {
        presentFrame(canvas, reusable, page, scale, sharp ? sharpDpr : dpr);
        if (visible && renderState.bitmapFrames.get(reusableKey) === reusable)
          renderState.bitmapFrames.delete(reusableKey);
      }
      return true;
    }
    if (isVisiblePage() && !canvas.width) {
      const fallback = renderState.bitmapFrames.get(frameKey(previewDpr));
      if (fallback) presentFrame(canvas, fallback, page, scale, previewDpr);
    }
    const viewport = page.getViewport({ scale }),
      frame = document.createElement('canvas');
    frame.width = Math.ceil(geometry.width * dpr);
    frame.height = Math.ceil(geometry.height * dpr);
    frame.pdfFrame = geometry;
    frame.pdfFilter = filter;
    frame.pdfBionicKey = bionicKey;
    const transform = [dpr, 0, 0, dpr, -geometry.x * dpr, -geometry.y * dpr],
      skip = removal?.render?.operationsFilter;
    // pdf.js asks about each operator right before running it, in order: the cover is
    // painted there, between the page's scan and the translation drawn over it.
    const pendingCovers = cover && new Map(cover.plan);
    const operationsFilter = cover
      ? (index) => {
          const rects = pendingCovers.get(index);
          if (rects) {
            pendingCovers.delete(index);
            if (!skip || skip(index - 1))
              cover.paint(frame.getContext('2d'), rects, scale, transform);
          }
          return skip ? skip(index) : true;
        }
      : skip;
    const task = page.render({
      canvasContext: frame.getContext('2d'),
      viewport,
      transform,
      ...removal?.render,
      ...(operationsFilter ? { operationsFilter } : {}),
      ...fonts?.render,
      ...(glyphs ? { bionicGlyphs: glyphs } : {}),
    });
    Object.assign(task, {
      previewPage: page,
      previewScale: scale,
      previewDpr: dpr,
      previewCrop: cropKey,
      previewFilter: filter,
      previewBionicKey: bionicKey,
    });
    renderState.pageTasks.set(canvas, task);
    task.onContinue = (continuation) => {
      const resume = () => {
        if (renderState.pageTasks.get(canvas) !== task) return;
        if (!currentDraw()) {
          renderState.pageTasks.delete(canvas);
          task.cancel();
          return;
        }
        if (
          renderState.previewScrolling &&
          !motion.pinching.value &&
          number &&
          !renderState.visiblePages.has(number)
        ) {
          renderState.pageTasks.delete(canvas);
          task.cancel();
          return;
        }
        requestAnimationFrame(continuation);
      };
      resume();
    };
    task.previewResult = (async () => {
      try {
        await task.promise;
        if (
          renderState.pageTasks.get(canvas) !== task ||
          !currentDraw() ||
          bionicPreferenceKey(number, translated) !== bionicKey
        )
          return false;
        const visible = isVisiblePage();
        if (!number || visible) presentFrame(canvas, frame, page, scale, dpr);
        if (!visible) renderState.bitmapFrames.set(key, frame);
        if (number && dpr > previewDpr) renderState.bitmapFrames.delete(frameKey(previewDpr));
        return true;
      } catch (e) {
        if (e.name !== 'RenderingCancelledException') throw e;
        return false;
      } finally {
        if (renderState.pageTasks.get(canvas) === task) renderState.pageTasks.delete(canvas);
        if (renderState.bitmapFrames.get(key) !== frame) {
          frame.width = 0;
          frame.height = 0;
        }
      }
    })();
    return task.previewResult;
  }

  async function animatePDF(p, page, previous, translated = view.showTranslations.value) {
    try {
      if (!activity.foreground.value) return;
      const host = renderState.pageEls.get(p.number);
      if (!host) return;
      const rect = host.getBoundingClientRect(),
        readerRect = view.reader.value.getBoundingClientRect();
      if (
        rect.bottom < readerRect.top ||
        rect.top > readerRect.bottom ||
        rect.right < readerRect.left ||
        rect.left > readerRect.right
      )
        return;
      const scale = view.zoom.value;
      const boxes = p.blocks
        .filter((b) => b.math && b.text !== b.translation)
        .map((b) => (translated ? b.translatedBox : b.sourceBox))
        .filter((b) => b && [b.x, b.y, b.width, b.height].every(Number.isFinite))
        .map((b) => ({
          x: b.x * scale,
          y: b.y * scale,
          width: b.width * scale,
          height: b.height * scale,
        }));
      const controller = new AbortController();
      renderState.revealControllers.add(controller);
      try {
        await revealPDF({
          canvas: renderState.canvasEls.get(p.number),
          page,
          scale,
          host,
          boxes,
          previous,
          signal: controller.signal,
        });
      } catch {
      } finally {
        renderState.revealControllers.delete(controller);
      }
    } finally {
      if (previous) previous.width = previous.height = 0;
    }
  }

  async function renderPages(animate = false, force = false, viewportOverride = null, retry = 0) {
    if (!activity.foreground.value || (!force && motion.fitResizing)) return;
    if (viewportOverride === null) renderState.scheduledViewport = null;
    await nextTick();
    if (!activity.foreground.value || (!force && motion.fitResizing)) return;
    const viewport = viewportOverride || actions.readerViewport.viewportPages(),
      ordered =
        motion.fitResizing || renderState.previewScrolling
          ? viewport.filter((p) => renderState.visiblePages.has(p.number))
          : viewport;
    await nextTick();
    if (!activity.foreground.value || (!force && motion.fitResizing)) return;
    if (renderState.previewScrolling && !force) {
      for (const [canvas, task] of renderState.pageTasks) {
        if (!task.previewPage) continue;
        const number = Number(canvas.closest('.page')?.dataset.page);
        if (number && !renderState.visiblePages.has(number)) {
          renderState.pageTasks.delete(canvas);
          task.cancel();
        }
      }
    }
    // Keep offscreen prefetch frames in the bounded cache, not in a second
    // resident/composited canvas. High zoom otherwise exhausts GPU tile memory.
    for (const [number, canvas] of renderState.canvasEls) {
      if (renderState.visiblePages.has(number) || !canvas.width) continue;
      renderState.canvasCache.delete(canvas);
      canvas.width = canvas.height = 0;
    }
    const token = ++renderState.renderEpoch;
    const renderPage = async (source) => {
      const p = actions.rootActions.displayedPage(source);
      if (token !== renderState.renderEpoch || !session.pdf) return;
      const translated = view.showTranslations.value;
      const page = await displayPDFPage(p, translated);
      if (token !== renderState.renderEpoch) return;
      let previous =
        animate && p.mathDocument && renderState.visiblePages.has(p.number)
          ? snapshot(renderState.canvasEls.get(p.number))
          : null;
      try {
        const painted = await draw(
          page,
          renderState.canvasEls.get(p.number),
          view.zoom.value,
          renderState.previewScrolling && !force && !motion.zoomTargetPending,
          !!(p.mathDocument && translated),
        );
        if (token !== renderState.renderEpoch) return;
        if (previous && painted) {
          void animatePDF(p, page, previous, translated);
          previous = null;
        }
      } finally {
        if (previous) previous.width = previous.height = 0;
      }
      // Visible pages take priority; release the farthest prefetch bitmap if the resident budget fills.
      let bytes = [...renderState.canvasEls.values()].reduce(
        (n, c) => n + c.width * c.height * 4,
        0,
      );
      for (const candidate of [...ordered].reverse()) {
        if (bytes <= 64 * 1024 * 1024) break;
        if (renderState.visiblePages.has(candidate.number)) continue;
        const canvas = renderState.canvasEls.get(candidate.number);
        if (!canvas) continue;
        bytes -= canvas.width * canvas.height * 4;
        releaseCanvas(canvas);
      }
    };
    // A slow page must not leave its visible neighbour blank. Keep two paint
    // lanes for visible pages; prefetch starts only after those lanes finish.
    // One page that cannot be drawn must not abort the pass for the pages after it.
    const paint = async (source) => {
      try {
        await renderPage(source);
      } catch (error) {
        console.error('Page ' + source.number + ' could not be drawn', error);
      }
    };
    const visible = ordered.filter((p) => renderState.visiblePages.has(p.number));
    let next = 0;
    await Promise.all(
      Array.from({ length: Math.min(2, visible.length) }, async () => {
        while (next < visible.length && token === renderState.renderEpoch)
          await paint(visible[next++]);
      }),
    );
    // Virtualization mounts several rows for stable scrolling, but rasterizing
    // all of them wastes CPU and bitmap memory before the reader reaches them.
    let prefetched = 0;
    // A zoom already requests sharp visible frames. Do not rasterize two
    // additional pages at every intermediate scale while the anchor settles.
    for (const source of motion.zoomTargetPending ? [] : ordered) {
      if (token !== renderState.renderEpoch) return;
      if (!renderState.visiblePages.has(source.number)) {
        if (prefetched++ >= 2) break;
        await paint(source);
      }
    }
    if (token !== renderState.renderEpoch) return;
    // Nothing else repaints a visible page that came out empty until the next scroll or zoom.
    if (
      retry < PAINT_RETRIES &&
      visible.some((p) => {
        const canvas = renderState.canvasEls.get(p.number);
        return canvas?.isConnected && !canvas.width && renderState.visiblePages.has(p.number);
      })
    ) {
      clearTimeout(paintRetryTimer);
      paintRetryTimer = setTimeout(
        () => void renderPages(false, force, null, retry + 1),
        PAINT_RETRY_MS * 2 ** retry,
      );
    }
    if (actions.readerFit.updateReaderInsets() && view.fitMode.value !== 'manual')
      actions.readerFit.applyFit();
  }
  return {
    suspendRendering,
    releaseCanvas,
    resetBitmaps,
    bindPage,
    bindCanvas,
    displayPDFPage,
    mathSource,
    nativeSource,
    presentFrame,
    draw,
    animatePDF,
    renderPages,
  };
}
