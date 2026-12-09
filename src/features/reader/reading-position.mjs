import { computed, nextTick } from 'vue';
import { t } from '../../i18n/index.mjs';
import {
  cropFromView,
  cropViewFields,
  normalizeCrop,
  setCropAxis,
} from '../../../shared/reader/crop-geometry.mjs';
import { mapCompactedCrop } from './render-resolution.mjs';
import { isFormulaBlock } from './formula-regions.mjs';
import { quickLinkBox } from './quick-links.mjs';

/**
 * Pick the first paragraph intersecting the reader viewport and record its
 * offset from the top of the viewport. The block ID is shared by source and translated
 * layouts, while the offset is independent of the page's compacted height.
 */
export function findVisibleParagraphAnchor(
  page,
  {
    pageTop,
    pageLeft = 0,
    viewportTop,
    viewportBottom,
    clipTop = -Infinity,
    clipBottom = Infinity,
    viewportLeft = -Infinity,
    viewportRight = Infinity,
    zoom = 1,
    translated = false,
  } = {},
) {
  const top = Math.max(viewportTop, clipTop),
    bottom = Math.min(viewportBottom, clipBottom);
  const visible = [];
  for (const block of page.blocks) {
    const box = quickLinkBox(block, translated);
    if (!box || box.width <= 0 || box.height <= 0) continue;
    const y = pageTop + box.y * zoom,
      x = pageLeft + box.x * zoom,
      height = box.height * zoom;
    if (
      y + height <= top ||
      y >= bottom ||
      x + box.width * zoom <= viewportLeft ||
      x >= viewportRight
    )
      continue;
    visible.push({ block, y, height });
  }
  visible.sort((a, b) => a.y - b.y);
  const prose = visible.filter(({ block }) => !isFormulaBlock(block));
  const candidates = prose.length ? prose : visible;
  const first = candidates.find(({ y }) => y >= viewportTop) || candidates.at(-1);
  return first
    ? { blockId: first.block.id, offsetY: first.y - viewportTop, blockHeight: first.height }
    : null;
}

export function anchoredParagraphTarget(anchor, targetTop, targetHeight) {
  // A paragraph crossing the top edge may have a very different translated height.
  const offset =
    anchor.offsetY < 0 ? (anchor.offsetY / anchor.blockHeight) * targetHeight : anchor.offsetY;
  return targetTop - offset;
}

export function createReadingPosition({
  session,
  renderState,
  preferences,
  view: readerView,
  shell,
  feedback,
  annotations,
  actions,
}) {
  const currentCrop = computed(() => normalizeCrop(readerView.pageCrop.value));

  function croppedPage(p) {
    p = actions.rootActions.displayedPage(p);
    const crop = mapCompactedCrop(currentCrop.value, p);
    return {
      number: p.number,
      width: p.width * (1 - crop.left - crop.right),
      height: p.height * (1 - crop.top - crop.bottom),
    };
  }

  function visiblePageHost(host) {
    return host?.closest('.page-wrap') || host;
  }

  function captureVisibleParagraphAnchor(translated = readerView.showTranslations.value) {
    const el = readerView.reader.value;
    if (!el) return null;
    const bounds = el.getBoundingClientRect(),
      candidates = [];
    for (const [number, host] of renderState.pageEls) {
      const source = session.pages.value[number - 1];
      if (!source) continue;
      const frame = visiblePageHost(host)?.getBoundingClientRect(),
        pageBox = host.getBoundingClientRect();
      if (!frame || !pageBox) continue;
      const left = Math.max(bounds.left, frame.left),
        right = Math.min(bounds.right, frame.right),
        top = bounds.top,
        bottom = bounds.bottom;
      if (right <= left || frame.bottom <= top || frame.top >= bottom) continue;
      const page = actions.rootActions.displayedPage(source),
        anchor = findVisibleParagraphAnchor(page, {
          pageTop: pageBox.top,
          pageLeft: pageBox.left,
          viewportTop: top,
          viewportBottom: bottom,
          clipTop: frame.top,
          clipBottom: frame.bottom,
          viewportLeft: left,
          viewportRight: right,
          zoom: readerView.zoom.value,
          translated,
        });
      if (anchor) candidates.push({ ...anchor, page: source.number });
    }
    const anchor = candidates.sort((a, b) => a.offsetY - b.offsetY)[0];
    return anchor ? { ...anchor, epoch: session.epoch } : null;
  }

  function restoreVisibleParagraphAnchor(anchor) {
    if (!anchor || anchor.epoch !== session.epoch) return false;
    const el = readerView.reader.value,
      source = session.pages.value[anchor.page - 1],
      host = source && renderState.pageEls.get(anchor.page);
    if (!el || !source || !host) return false;
    const page = actions.rootActions.displayedPage(source),
      block = page.blocks.find((candidate) => candidate.id === anchor.blockId),
      box = quickLinkBox(block, readerView.showTranslations.value);
    if (!box) return false;
    const scale = readerView.zoom.value,
      top = host.getBoundingClientRect().top + box.y * scale,
      delta =
        anchoredParagraphTarget(anchor, top, box.height * scale) - el.getBoundingClientRect().top;
    if (Math.abs(delta) > 0.5) el.scrollTop += delta;
    return true;
  }

  // Last non-zero crop of this document, so Trim Margins can switch it back on.
  let trimmedCrop = null;
  function toggledCrop() {
    const crop = currentCrop.value;
    if (crop.x || crop.y) {
      trimmedCrop = { ...crop, epoch: session.epoch };
      return normalizeCrop();
    }
    if (trimmedCrop?.epoch === session.epoch) return normalizeCrop(trimmedCrop);
    const defaults = {
      x: preferences.defaultPageCropX.value,
      y: preferences.defaultPageCropY.value,
    };
    return defaults.x || defaults.y ? normalizeCrop(defaults) : normalizeCrop({ x: 0.1, y: 0.1 });
  }

  async function applyCrop(crop) {
    if (!session.pages.value.length) return;
    const view = readingView(),
      token = session.epoch;
    if (!view) return;
    const nextCrop = normalizeCrop(crop);
    readerView.pageCrop.value = nextCrop;
    await nextTick();
    if (token !== session.epoch) return;
    await restoreReadingView({
      ...view,
      ...cropViewFields(nextCrop),
    });
    actions.readerViewport.viewportPages();
    actions.readerViewport.scheduleViewport();
    scheduleReadingSave();
  }

  async function changeCrop(action) {
    const crop = currentCrop.value;
    if (action === 'crop:reset') return applyCrop();
    if (action === 'crop:toggle') return applyCrop(toggledCrop());
    const [, axis, step] = action.split(':');
    if (!['x', 'y'].includes(axis)) return;
    const next = Math.max(
      0,
      Math.min(0.8, Math.round((crop[axis] + (step === 'more' ? 0.05 : -0.05)) * 100) / 100),
    );
    return applyCrop(setCropAxis(crop, axis, next));
  }

  function readingView() {
    const el = readerView.reader.value,
      p = session.pages.value[readerView.active.value - 1],
      host = p && renderState.pageEls.get(p.number);
    if (!el || !host) return null;
    const bounds = el.getBoundingClientRect(),
      box = visiblePageHost(host).getBoundingClientRect(),
      style = getComputedStyle(el);
    const view = {
      page: p.number,
      offsetX: Math.max(
        -16,
        Math.min(16, (bounds.left + parseFloat(style.paddingLeft) - box.left) / box.width),
      ),
      offsetY: Math.max(
        -16,
        Math.min(16, (bounds.top + parseFloat(style.paddingTop) - box.top) / box.height),
      ),
      zoom: readerView.zoom.value,
      fit: readerView.fitMode.value,
      direction: readerView.direction.value,
      columns: readerView.columns.value,
      sidebar: readerView.sidebar.value,
      sidebarMode: shell.sidebarMode.value,
      showTranslations: readerView.showTranslations.value,
      ...cropViewFields(currentCrop.value),
    };
    session.lastReadingView = view;
    return view;
  }

  async function saveReadingView({ strict = false, fallbackView } = {}) {
    clearTimeout(session.readingSaveTimer);
    if (session.restoringView.value || session.loading.value) return;
    const view = readingView() || fallbackView;
    if (view)
      try {
        if (session.currentRecentId) {
          const id = session.currentRecentId,
            status = actions.rootActions.translationSnapshot();
          const recents = window.previewRecents;
          if (typeof recents?.setViewAndTranslationStatus === 'function')
            await recents.setViewAndTranslationStatus(id, view, status);
          else {
            await recents?.setView?.(id, view);
            await recents?.setTranslationStatus?.(id, status);
          }
        }
        await window.previewDocuments?.saveView(view);
      } catch (error) {
        feedback.error.value = t('error.saveReadingPosition');
        if (strict) throw error;
      }
  }

  function scheduleReadingSave() {
    if (session.restoringView.value || session.loading.value || !session.currentRecentId) return;
    clearTimeout(session.readingSaveTimer);
    session.readingSaveTimer = setTimeout(saveReadingView, 180);
  }

  async function restoreReadingView(view) {
    readerView.pageCrop.value = cropFromView(
      view,
      preferences.defaultPageCropEnabled.value
        ? { x: preferences.defaultPageCropX.value, y: preferences.defaultPageCropY.value }
        : { x: 0, y: 0 },
    );
    shell.sidebarMode.value =
      view?.sidebarMode === 'outline' && shell.documentOutline.value.length
        ? 'outline'
        : view?.sidebarMode === 'annotations' && annotations.annotations.value.length
          ? 'annotations'
          : 'thumbnails';
    if (view) {
      readerView.direction.value = view.direction;
      readerView.columns.value = view.columns;
      readerView.sidebar.value = view.sidebar;
      readerView.showTranslations.value = view.showTranslations;
      readerView.fitMode.value = view.fit;
      readerView.zoom.value = view.zoom;
      readerView.active.value = Math.min(session.pages.value.length, Math.max(1, view.page));
      readerView.pageEntry.value = readerView.active.value;
    }
    actions.readerViewport.mountAroundPage(readerView.active.value);
    await nextTick();
    if (session.documentOpening.value)
      await new Promise((resolve) => requestAnimationFrame(resolve));
    actions.readerFit.applyFit();
    await nextTick();
    actions.readerFit.updateReaderInsets();
    actions.readerFit.applyFit();
    await nextTick();
    const el = readerView.reader.value,
      host = renderState.pageEls.get(readerView.active.value);
    if (!el || !host) return;
    // A page-relative anchor survives viewport, scrollbar and fit-size changes.
    const bounds = el.getBoundingClientRect(),
      box = visiblePageHost(host).getBoundingClientRect(),
      style = getComputedStyle(el);
    el.scrollLeft +=
      box.left - bounds.left - parseFloat(style.paddingLeft) + (view?.offsetX || 0) * box.width;
    el.scrollTop +=
      box.top - bounds.top - parseFloat(style.paddingTop) + (view?.offsetY || 0) * box.height;
  }
  return {
    croppedPage,
    visiblePageHost,
    captureVisibleParagraphAnchor,
    restoreVisibleParagraphAnchor,
    changeCrop,
    readingView,
    saveReadingView,
    scheduleReadingSave,
    restoreReadingView,
    applyCrop,
  };
}
