import { localize } from '../i18n/localize';

const en = {
  gallery: 'Page Gallery',
  page: 'Page {page}',
  copyPage: 'Copy Page',
  copyPages: 'Copy Pages',
  pastePage: 'Paste Page',
  pastePages: 'Paste Pages',
  duplicate: 'Duplicate',
  moveFirst: 'Move to Beginning',
  moveEarlier: 'Move Earlier',
  moveLater: 'Move Later',
  moveLast: 'Move to End',
  rotateRight: 'Rotate Right',
  rotateLeft: 'Rotate Left',
  deletePage: 'Delete Page',
  deletePages: 'Delete Pages',
  saved: 'Page Changes Saved',
  undone: 'Page Edit Undone',
  redone: 'Page Edit Redone',
  nothingToUndo: 'Nothing to Undo',
  nothingToRedo: 'Nothing to Redo',
  staleUndo: 'Can’t Undo: Annotations Changed',
  staleRedo: 'Can’t Redo: Annotations Changed',
};

const zh: typeof en = {
  gallery: '页面画廊',
  page: '第 {page} 页',
  copyPage: '拷贝页面',
  copyPages: '拷贝页面',
  pastePage: '粘贴页面',
  pastePages: '粘贴页面',
  duplicate: '复制',
  moveFirst: '移到开头',
  moveEarlier: '前移',
  moveLater: '后移',
  moveLast: '移到末尾',
  rotateRight: '向右旋转',
  rotateLeft: '向左旋转',
  deletePage: '删除页面',
  deletePages: '删除页面',
  saved: '页面变更已保存',
  undone: '已撤销页面编辑',
  redone: '已重做页面编辑',
  nothingToUndo: '没有可撤销的操作',
  nothingToRedo: '没有可重做的操作',
  staleUndo: '批注已更改，无法撤销',
  staleRedo: '批注已更改，无法重做',
};

/** This module's words in the interface language. */
const table = localize('gallery/strings', zh, en);

export type GalleryString = keyof typeof en;

/** A gallery string in the interface language, `{name}` filled from `values`. */
export function gt(key: GalleryString, values: Record<string, string | number> = {}): string {
  const text = table()[key];
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
}
