import { localize } from '../i18n/localize';

const zh = {
  followReference: '跳转到 PDF 引用',
  openLink: '打开链接',
  returnToPosition: '返回之前的位置',
  returnToPage: '返回第 {page} 页',
  createQuickLink: '创建双向快捷返回链接',
  returnToSearchResult: '返回搜索结果',
  returnToOriginalParagraph: '返回原文段落',
  quickLinkSaveFailed: '快捷链接保存失败',
  go: '前往',
  previousPage: '上一页',
  nextPage: '下一页',
  firstPage: '第一页',
  lastPage: '最后一页',
  goToPercent: '前往 {percent}%',
  back: '后退',
  forward: '前进',
  restoreDocuments: '启动时恢复文档',
  navigation: '导航',
  pageCrop: '页面裁剪',
  adjustCrop: '调整裁剪…',
  adjustCropTitle: '调整裁剪',
  cropHint: '拖动边缘调整裁剪范围。裁剪将应用于所有页面。',
  trimMargins: '裁掉页边距',
  cropMoreHorizontally: '横向裁剪更多',
  cropLessHorizontally: '横向裁剪更少',
  cropMoreVertically: '纵向裁剪更多',
  cropLessVertically: '纵向裁剪更少',
  resetCrop: '恢复裁剪',
  cancel: '取消',
  apply: '应用',
  reset: '重置',
  left: '左',
  right: '右',
  top: '上',
  bottom: '下',
  loadingPage: '正在加载页面…',
  previewFailed: '无法加载页面预览。',
  layout: '布局',
  vertical: '垂直',
  horizontal: '水平',
  readingBehavior: '阅读行为',
  documentProcessing: '文档处理',
  forceSmoothScrolling: '强制平滑滚动',
  forceSmoothScrollingHint:
    '即使使用有段落感的鼠标滚轮或输入不均匀的触控板，页面也会随每次滚动平滑滑动，而不是跳动。移动会有不到一秒的缓动；开启“减少动态效果”时不生效。',
  smoothScrollingMouseOnly: '仅用于鼠标',
  autoHideHeader: '自动隐藏标题栏',
  defaultPageCrop: '默认页面裁剪',
  defaultPageCropHint:
    '打开没有已保存裁剪设置的文档时生效。横向、纵向均从两侧等量裁剪，每个方向合计不超过 50%。不影响源文件。',
  cropHorizontal: '横向',
  cropVertical: '纵向',
} as const;

type NavigationStringKey = keyof typeof zh;

const en: Record<NavigationStringKey, string> = {
  followReference: 'Follow PDF reference',
  openLink: 'Open link',
  returnToPosition: 'Return to previous position',
  returnToPage: 'Return to page {page}',
  createQuickLink: 'Create a two-way quick return link',
  returnToSearchResult: 'Return to search results',
  returnToOriginalParagraph: 'Return to original paragraph',
  quickLinkSaveFailed: 'Could not save quick link',
  go: 'Go',
  previousPage: 'Previous Page',
  nextPage: 'Next Page',
  firstPage: 'First Page',
  lastPage: 'Last Page',
  goToPercent: 'Go to {percent}%',
  back: 'Back',
  forward: 'Forward',
  restoreDocuments: 'Restore documents on startup',
  navigation: 'Navigation',
  pageCrop: 'Page Crop',
  adjustCrop: 'Adjust Crop…',
  adjustCropTitle: 'Adjust Crop',
  cropHint: 'Drag the edges to adjust the crop. It applies to all pages.',
  trimMargins: 'Trim Margins',
  cropMoreHorizontally: 'Crop More Horizontally',
  cropLessHorizontally: 'Crop Less Horizontally',
  cropMoreVertically: 'Crop More Vertically',
  cropLessVertically: 'Crop Less Vertically',
  resetCrop: 'Reset Crop',
  cancel: 'Cancel',
  apply: 'Apply',
  reset: 'Reset',
  left: 'Left',
  right: 'Right',
  top: 'Top',
  bottom: 'Bottom',
  loadingPage: 'Loading page…',
  previewFailed: 'Could not load the page preview.',
  layout: 'Layout',
  vertical: 'Vertical',
  horizontal: 'Horizontal',
  readingBehavior: 'Reading behavior',
  documentProcessing: 'Document processing',
  forceSmoothScrolling: 'Force smooth scrolling',
  forceSmoothScrollingHint:
    'Pages glide to every wheel movement instead of jumping, even with a notched mouse wheel or uneven trackpad input. Movement eases in over a fraction of a second; turned off while Reduce Motion is on.',
  smoothScrollingMouseOnly: 'Only for mouse',
  autoHideHeader: 'Auto-hide header',
  defaultPageCrop: 'Default page crop',
  defaultPageCropHint:
    'Applies when opening documents without a saved crop. Crops equally from both sides, up to 50% in total per direction. Does not change the source file.',
  cropHorizontal: 'Horizontal',
  cropVertical: 'Vertical',
};

/** This module's words in the interface language. */
const table = localize('navigation/strings', zh, en);

/** The navigation commands' and controls' labels in the interface language, as the Electron app
 * words them (`navigator.*`, the Go menu, `settings.restoreDocuments`); `{name}` placeholders are
 * filled from `values`. */
export function navText(key: NavigationStringKey, values: Record<string, string | number> = {}) {
  const text: string = table()[key];
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}
