import { uiLanguage } from '../shell/strings';

const zh = {
  tabs: '标签页',
  window: '窗口',
  newTab: '新建标签页',
  closeTab: '关闭标签页',
  closeOtherTabs: '关闭其他标签页',
  closeDocument: '关闭文档',
  reopenClosedTab: '重新打开关闭的标签页',
  showPreviousTab: '显示上一个标签页',
  showNextTab: '显示下一个标签页',
  pageGallery: '页面画廊',
} as const;

type TabStringKey = keyof typeof zh;

const en: Record<TabStringKey, string> = {
  tabs: 'Tabs',
  window: 'Window',
  newTab: 'New Tab',
  closeTab: 'Close Tab',
  closeOtherTabs: 'Close Other Tabs',
  closeDocument: 'Close Document',
  reopenClosedTab: 'Reopen Closed Tab',
  showPreviousTab: 'Show Previous Tab',
  showNextTab: 'Show Next Tab',
  pageGallery: 'Page Gallery',
};

/** The tab bar's and the tab commands' labels, in the interface language (the Electron app's menu labels). */
export function tabText(key: TabStringKey): string {
  return uiLanguage() === 'zh' ? zh[key] : en[key];
}
