import { uiLanguage } from '../shell/strings';

const zh = {
  colors: ['黄色', '绿色', '青色', '红色', '紫色'],
  comment: '批注',
  delete: '删除高亮',
  confirmDelete: '再次点击以删除',
  copy: '拷贝',
  deleteItem: '删除',
  originalHighlight: '原文高亮',
  close: '关闭',
  save: '保存',
  placeholder: '写下批注…',
};

const en: typeof zh = {
  colors: ['Yellow', 'Green', 'Cyan', 'Red', 'Purple'],
  comment: 'Comment',
  delete: 'Delete highlight',
  confirmDelete: 'Click again to delete',
  copy: 'Copy',
  deleteItem: 'Delete',
  originalHighlight: 'Original highlight',
  close: 'Close',
  save: 'Save',
  placeholder: 'Write a comment…',
};

/** The annotation layer's strings in the interface language. */
export function strings() {
  return uiLanguage() === 'zh' ? zh : en;
}
