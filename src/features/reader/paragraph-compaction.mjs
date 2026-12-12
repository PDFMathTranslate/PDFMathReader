import { computed, shallowRef, watch, markRaw, onBeforeUnmount } from 'vue';

export function compactBands(occupied, rowScale, pageHeight, lineHeight, edgesOnly = false) {
  const first = occupied.findIndex(Boolean),
    last = occupied.findLastIndex(Boolean);
  if (first < 0) return [];
  const target = 1.5 * lineHeight,
    cuts = [],
    // Two adjacent edges together leave one normal paragraph gap.
    edge = target / 2,
    leadingEnd = first / rowScale - edge,
    trailingStart = (last + 1) / rowScale + edge;
  if (leadingEnd > 2) cuts.push({ start: 0, end: leadingEnd });
  for (let row = first; !edgesOnly && row < last;) {
    if (occupied[row]) {
      row++;
      continue;
    }
    const start = row;
    while (row < last && !occupied[row]) row++;
    const gap = (row - start) / rowScale;
    if (gap > target + 2) cuts.push({ start: start / rowScale + target, end: row / rowScale });
  }
  if (pageHeight - trailingStart > 2) cuts.push({ start: trailingStart, end: pageHeight });
  return cuts.filter((c) => c.start >= 0 && c.end <= pageHeight && c.end > c.start);
}

export function mapCompactY(y, cuts, inverse = false) {
  let removed = 0;
  for (const cut of cuts) {
    const edge = inverse ? cut.start - removed : cut.start;
    if (y <= edge) break;
    if (inverse) removed += cut.end - cut.start;
    else removed += Math.min(y, cut.end) - cut.start;
  }
  return y + (inverse ? removed : -removed);
}
export function mapCompactRect(rect, cuts, inverse = false) {
  if (!rect || !Number.isFinite(rect.y)) return rect;
  const y = mapCompactY(rect.y, cuts, inverse);
  return {
    ...rect,
    y,
    ...(Number.isFinite(rect.height)
      ? { height: mapCompactY(rect.y + rect.height, cuts, inverse) - y }
      : {}),
  };
}

// PDF text extraction does not honor vector clipping. Mark each retained band
// and filter its text stream so selection/search never see hidden duplicate runs.
export function compactTextDocument(document, bands, height) {
  const pages = new Map();
  return markRaw(
    new Proxy(document, {
      get(target, key) {
        if (key === 'getPage')
          return async (number) => {
            if (pages.has(number)) return pages.get(number);
            const page = await target.getPage(number);
            const text = async (options = {}) => {
              const content = await page.getTextContent({ ...options, includeMarkedContent: true });
              const stack = [],
                items = [];
              let band;
              for (const item of content.items) {
                if (item.type === 'beginMarkedContent' || item.type === 'beginMarkedContentProps') {
                  stack.push(band);
                  if (item.tag?.startsWith('CompactBand')) band = bands[Number(item.tag.slice(11))];
                } else if (item.type === 'endMarkedContent') band = stack.pop();
                else if (item.transform) {
                  const baseline = height - item.transform[5];
                  if (!band || (baseline >= band.top - 1 && baseline <= band.bottom + 1))
                    items.push(item);
                }
              }
              return { ...content, items };
            };
            const wrapped = new Proxy(page, {
              get(p, name) {
                if (name === 'getTextContent') return text;
                if (name === 'streamTextContent')
                  return (options) =>
                    new ReadableStream({
                      async start(controller) {
                        try {
                          controller.enqueue(await text(options));
                          controller.close();
                        } catch (error) {
                          controller.error(error);
                        }
                      },
                    });
                const value = Reflect.get(p, name);
                return typeof value === 'function' ? value.bind(p) : value;
              },
            });
            pages.set(number, wrapped);
            return wrapped;
          };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  );
}

export function typicalLineHeight(items) {
  const runs = items.filter((t) => t.str?.trim() && t.transform);
  const sizes = runs
    .map((t) => Math.hypot(t.transform[2], t.transform[3]))
    .filter((n) => n > 4 && n < 60)
    .sort((a, b) => a - b);
  if (!sizes.length) return null;
  const font = sizes[Math.floor(sizes.length / 2)];
  const ys = runs.map((t) => t.transform[5]).sort((a, b) => a - b);
  const advances = ys
    .slice(1)
    .map((y, i) => y - ys[i])
    .filter((gap) => gap >= font * 0.8 && gap <= font * 2)
    .sort((a, b) => a - b);
  return advances.length ? advances[Math.floor(advances.length / 2)] : font * 1.2;
}

// Reuse the parsed source as more pages of the same document enter the render window.
const embeddingSources = new WeakMap();

// Produce a temporary vector PDF, leaving the source and translation cache intact.
// Translation blocks are painted into the occupancy analysis only when the
// translation surface is the one being compacted. Original-page compaction
// must not reserve space for hidden translations.
export async function compactPDF(
  document,
  number,
  getDocument,
  blocks,
  { overlayTranslations = true } = {},
) {
  const page = await document.getPage(number);
  if (page.rotate) return null;
  const viewport = page.getViewport({ scale: 1 });
  const scale = Math.min(1, 768 / viewport.width);
  const raster = window.document.createElement('canvas');
  const view = page.getViewport({ scale });
  raster.width = Math.ceil(view.width);
  raster.height = Math.ceil(view.height);
  try {
    const context = raster.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: context, viewport: view }).promise;
    const occupiedRows = () => {
      const pixels = context.getImageData(0, 0, raster.width, raster.height).data;
      const rows = Array(raster.height).fill(false);
      for (let y = 0; y < raster.height; y++)
        for (let x = 0; x < raster.width; x++) {
          const i = (y * raster.width + x) * 4;
          if (pixels[i + 3] > 0 && Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) < 255) {
            rows[y] = true;
            break;
          }
        }
      return rows;
    };
    // Inspector translations live in DOM overlays. Compose their occupied area
    // into the analysis image so hidden source lines do not reserve whitespace.
    for (const b of overlayTranslations ? blocks.filter((b) => !b.math && b.translation) : []) {
      const font = b.fontSize || 12;
      // Match the overlay's white cover (minimum height plus cover padding);
      // otherwise descenders just below the box split gaps into short pieces.
      const pad = Math.max(3, font * 0.28);
      context.fillStyle = 'white';
      context.fillRect(
        (b.x - pad) * scale,
        (b.y - pad) * scale,
        (b.width + 2 * pad) * scale,
        (Math.max(b.height, font * 1.1) + 2 * pad) * scale,
      );
      context.font = `${b.bold ? '600 ' : ''}${font * scale}px serif`;
      let lines = 1,
        width = 0;
      for (const c of b.translation) {
        if (c === '\n') {
          lines++;
          width = 0;
          continue;
        }
        const advance = context.measureText(c).width;
        if (width + advance > b.width * scale && width > 0) {
          lines++;
          width = 0;
        }
        width += advance;
      }
      context.fillStyle = 'black';
      context.fillRect(
        b.x * scale,
        b.y * scale,
        b.width * scale,
        Math.min(b.height, lines * font * 1.2) * scale,
      );
    }
    const occupied = occupiedRows();
    const content = await page.getTextContent();
    const leading = typicalLineHeight(content.items);
    // Scans and figures without a text layer only lose their outer margins.
    const lineHeight = leading ?? Math.max(8, Math.min(24, viewport.height * 0.015));
    const blank = !occupied.some(Boolean) && !content.items.some((item) => item.str?.trim());
    const cuts = compactBands(occupied, scale, viewport.height, lineHeight, !leading);
    if (blank && viewport.height > lineHeight * 2)
      cuts.push({ start: 0, end: viewport.height - lineHeight * 2 });
    if (!cuts.length) return null;
    const {
      PDFDocument,
      pushGraphicsState,
      popGraphicsState,
      rectangle,
      clip,
      endPath,
      beginMarkedContent,
      endMarkedContent,
      PDFName,
    } = await import('pdf-lib');
    const output = await PDFDocument.create();
    const height = mapCompactY(viewport.height, cuts);
    const target = output.addPage([viewport.width, height]);
    const bands = [];
    if (!blank) {
      let original = embeddingSources.get(document);
      if (!original) {
        original = await PDFDocument.load(await document.getData());
        if (document.numPages > 1) embeddingSources.set(document, original);
      }
      const embedded = await output.embedPage(original.getPage(number - 1), {
        left: page.view[0],
        bottom: page.view[1],
        right: page.view[2],
        top: page.view[3],
      });
      let start = 0;
      for (const end of [...cuts.map((c) => c.start), viewport.height]) {
        const mapped = mapCompactY(start, cuts),
          h = end - start;
        if (h > 0) {
          bands.push({ top: mapped, bottom: mapped + h });
          target.pushOperators(
            beginMarkedContent(PDFName.of('CompactBand' + (bands.length - 1))),
            pushGraphicsState(),
            rectangle(0, height - mapped - h, viewport.width, h),
            clip(),
            endPath(),
          );
          target.drawPage(embedded, {
            x: 0,
            y: height - mapped + start - viewport.height,
            width: viewport.width,
            height: viewport.height,
          });
          target.pushOperators(popGraphicsState(), endMarkedContent());
        }
        const cut = cuts.find((c) => c.start === end);
        start = cut?.end ?? end;
      }
    }
    const task = getDocument({ data: await output.save() });
    try {
      const compactDocument = markRaw(await task.promise);
      return { cuts, height, document: compactTextDocument(compactDocument, bands, height) };
    } catch (error) {
      void task.destroy().catch(() => {});
      throw error;
    }
  } finally {
    raster.width = raster.height = 0;
  }
}

// Forward the remaining page fields so readers track the source page. A copied
// `visible` would rebuild this view, the document layout and every page's text
// emphasis on each scroll frame.
export function compactPageView(p, result) {
  const view = {
    height: result.height,
    blocks: p.blocks.map((b) => ({
      ...mapCompactRect(b, result.cuts),
      sourceBox: mapCompactRect(b.sourceBox, result.cuts),
      translatedBox: mapCompactRect(b.translatedBox, result.cuts),
    })),
    paragraphCompaction: result.cuts,
  };
  if (result.mode === 'source') {
    // Keep the translated PDF on the page object. The source compact PDF is a
    // separate display input so switching surfaces never loses translation
    // availability or causes the source cache to be mistaken for a result.
    view.sourceDocument = result.document;
  } else view.mathDocument = result.document;
  for (const key of Object.keys(p))
    if (!(key in view))
      Object.defineProperty(view, key, {
        enumerable: true,
        get: () => p[key],
        set: (value) => {
          p[key] = value;
        },
      });
  return view;
}

function releaseCompactDocument(document) {
  const task = document?.loadingTask;
  const promise = task?.destroy?.() ?? document?.destroy?.();
  void promise?.catch(() => {});
}

export function createParagraphCompaction({
  enabled,
  pages,
  sourceDocument,
  getDocument,
  changed,
  changing = () => () => {},
  mode = () => 'translation',
  scope = () => null,
}) {
  const results = shallowRef({ source: new Map(), translation: new Map() });
  let epoch = 0,
    disposed = false;
  const pageMode = (page, selectedMode) => {
    if (selectedMode === 'source') return 'source';
    // A ready page with no visible translated surface is still rendered from
    // the source PDF. Compact that source page instead of leaving a blank
    // section-sized sheet between translated pages.
    const visibleTranslation =
      !!page.mathDocument || page.blocks.some((b) => !b.math && b.translation && b.translated);
    return visibleTranslation ? 'translation' : 'source';
  };
  const activate = (page, result) => {
    const side = results.value[result.mode];
    const previous = side.get(page.number);
    if (!result.document && !previous?.document) {
      // Remember a page with no removable gaps without invalidating the layout.
      side.set(page.number, result);
      return;
    }
    const restore = result.document && changing(page, result);
    results.value = {
      ...results.value,
      [result.mode]: new Map(side).set(page.number, result),
    };
    changed(restore);
    releaseCompactDocument(previous?.document);
  };
  const clear = () => {
    for (const side of Object.values(results.value))
      for (const value of side.values()) releaseCompactDocument(value.document);
    results.value = { source: new Map(), translation: new Map() };
  };
  const scopedPages = computed(() => {
    const numbers = scope();
    return numbers
      ? Array.from(numbers, (number) => pages.value[number - 1]).filter(Boolean)
      : pages.value;
  });
  let source;
  watch(
    [
      enabled,
      pages,
      sourceDocument,
      mode,
      () => {
        if (!enabled.value) return null;
        if (mode() === 'source') return scopedPages.value;
        return scopedPages.value.map((p) => [
          p,
          p.status,
          p.mathDocument,
          ...p.blocks.map((b) => [b.status, b.translation, b.translated]),
        ]);
      },
    ],
    async () => {
      const id = ++epoch;
      // session.pdf is not reactive. Observe the pages ref even while compact
      // reading is disabled so closing a book releases both display sides.
      const current = pages.value.length ? sourceDocument() : null;
      if (source !== current) {
        clear();
        source = current;
      }
      if (!enabled.value || !source) return;
      const selectedMode = mode();
      for (const p of scopedPages.value) {
        if (id !== epoch || disposed) return;
        const resultMode = pageMode(p, selectedMode),
          sourceMode = resultMode === 'source';
        if (
          !sourceMode &&
          (p.status !== 'ready' ||
            (!p.mathDocument &&
              (!p.blocks.length || p.blocks.some((b) => !b.translation || b.status !== 'ready'))))
        )
          continue;
        const document = !sourceMode && p.mathDocument ? p.mathDocument : source,
          pageNumber = !sourceMode && p.mathDocument ? 1 : p.number,
          overlayTranslations = !sourceMode;
        // Retain one version per side, including negative results. Switching
        // views stays synchronous without pinning obsolete translated PDFs.
        const inputText = sourceMode ? '' : p.blocks.map((b) => b.translation).join('\n');
        const cached = results.value[resultMode].get(p.number);
        if (cached?.inputDocument === document && cached.inputText === inputText) continue;
        try {
          const result = await compactPDF(document, pageNumber, getDocument, p.blocks, {
            overlayTranslations,
          });
          if (id !== epoch || disposed) {
            releaseCompactDocument(result?.document);
            return;
          }
          activate(p, {
            ...result,
            inputDocument: document,
            inputText,
            mode: resultMode,
            pageNumber,
          });
        } catch {
          /* Keep the original layout if a page cannot be safely compacted. */
        }
      }
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    disposed = true;
    ++epoch;
    clear();
  });
  function display(p) {
    if (!enabled.value) return p;
    const selectedMode = pageMode(p, mode());
    const result = results.value[selectedMode].get(p.number);
    const document =
      selectedMode === 'translation' && p.mathDocument ? p.mathDocument : sourceDocument();
    const pageNumber = selectedMode === 'translation' && p.mathDocument ? 1 : p.number;
    if (
      !result?.document ||
      result.mode !== selectedMode ||
      result.inputDocument !== document ||
      result.pageNumber !== pageNumber ||
      (selectedMode === 'translation' &&
        result.inputText !== p.blocks.map((b) => b.translation).join('\n'))
    )
      return p;
    return compactPageView(p, result);
  }
  // One cached view per page keeps its identity until compaction inputs change.
  const views = new WeakMap();
  return (p) => {
    let view = views.get(p);
    if (!view) views.set(p, (view = computed(() => display(p))));
    return view.value;
  };
}
