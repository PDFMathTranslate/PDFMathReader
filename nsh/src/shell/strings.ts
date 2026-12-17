import { computed, locale } from 'nsh';
import { preferences } from '../settings/preferences';

const zh = {
  appName: 'PDFMathReader',
  pageOf: '第 {current} 页，共 {total} 页',
  pageCount: '{count} 页',
  toggleSidebar: '切换缩略图',
  showThumbnails: '显示页面缩略图',
  hideThumbnails: '隐藏页面缩略图',
  showAnnotations: '显示高亮和批注',
  hideAnnotations: '隐藏高亮和批注',
  showOriginal: '显示原文',
  showTranslated: '显示译文',
  translating: '正在翻译…',
  search: '搜索文档',
  settings: '翻译设置',
  sidebarView: '侧边栏视图',
  thumbnails: '缩略图',
  outline: '目录',
  goToPage: '转到第 {page} 页',
  zoom: '缩放',
  zoomIn: '放大',
  zoomOut: '缩小',
  zoomPercentage: '缩放比例',
  fitWidth: '适合宽度',
  pageNavigator: '页面导航',
  previousPage: '上一页',
  nextPage: '下一页',
  pageNumber: '页码',
  openPdf: '打开 PDF…',
  description: '打开或拖入 PDF，用您的语言阅读',
  recent: '最近文档',
  openDocument: '打开 {name}',
  remove: '移除',
  removeDocument: '移除 {name}',
  file: '文件',
  view: '显示',
  open: '打开…',
  library: '资料库',
  find: '查找…',
  preferences: '设置…',
  actualSize: '适合宽度',
  showTranslation: '显示译文',
  edit: '编辑',
  undo: '撤销',
  redo: '重做',
  copy: '拷贝',
  paste: '粘贴',
  duplicate: '复制页面',
  delete: '删除',
  selectAll: '全选',
} as const;

export type StringKey = keyof typeof zh;

const en: Record<StringKey, string> = {
  appName: 'PDFMathReader',
  pageOf: 'Page {current} of {total}',
  pageCount: '{count} pages',
  toggleSidebar: 'Toggle thumbnails',
  showThumbnails: 'Show page thumbnails',
  hideThumbnails: 'Hide page thumbnails',
  showAnnotations: 'Show highlights and comments',
  hideAnnotations: 'Hide highlights and comments',
  showOriginal: 'Show original text',
  showTranslated: 'Show translated text',
  translating: 'Translating…',
  search: 'Search document',
  settings: 'Translation settings',
  sidebarView: 'Sidebar view',
  thumbnails: 'Thumbnails',
  outline: 'Contents',
  goToPage: 'Go to page {page}',
  zoom: 'Zoom',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  zoomPercentage: 'Zoom percentage',
  fitWidth: 'Fit width',
  pageNavigator: 'Page navigator',
  previousPage: 'Previous page',
  nextPage: 'Next page',
  pageNumber: 'Page number',
  openPdf: 'Open PDF…',
  description: 'Open or drop a PDF to read it in your language',
  recent: 'Recent documents',
  openDocument: 'Open {name}',
  remove: 'Remove',
  removeDocument: 'Remove {name}',
  file: 'File',
  view: 'View',
  open: 'Open…',
  library: 'Library',
  find: 'Find…',
  preferences: 'Settings…',
  actualSize: 'Fit Width',
  showTranslation: 'Show Translation',
  edit: 'Edit',
  undo: 'Undo',
  redo: 'Redo',
  copy: 'Copy',
  paste: 'Paste',
  duplicate: 'Duplicate',
  delete: 'Delete',
  selectAll: 'Select All',
};

/** The interface language: the one chosen in Settings › Appearance, or with "System language"
 * Chinese when the system locale is Chinese, else English. */
export const uiLanguage = computed<'zh' | 'en'>(() => {
  const chosen = preferences().interfaceLanguage;
  if (chosen !== 'system') return chosen;
  return locale().toLowerCase().startsWith('zh') ? 'zh' : 'en';
});

export function t(key: StringKey, values: Record<string, string | number> = {}): string {
  const text = uiLanguage() === 'zh' ? zh[key] : en[key];
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
}
