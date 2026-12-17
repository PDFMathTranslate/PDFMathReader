import { uiLanguage } from '../shell/strings';

const zh = {
  searchOriginal: '搜索原文',
  searchTranslation: '搜索译文',
  documentText: '搜索文档文本',
  mode: '搜索模式',
  fuzzy: '模糊',
  exact: '精确',
  regex: '正则',
  invalidRegex: '正则表达式无效',
  searchFailed: '无法搜索此文档。',
  searching: '正在搜索…',
  noMatches: '无匹配项',
  found: '第 {current} / {total} 处，共 {pages} 页',
  previousMatch: '上一个匹配项',
  nextMatch: '下一个匹配项',
  clear: '清除',
  done: '完成',
  close: '关闭搜索',
};

const en: typeof zh = {
  searchOriginal: 'Search original',
  searchTranslation: 'Search translation',
  documentText: 'Search document text',
  mode: 'Search mode',
  fuzzy: 'Fuzzy',
  exact: 'Exact',
  regex: 'Regex',
  invalidRegex: 'Invalid regular expression',
  searchFailed: 'Search could not read this document.',
  searching: 'Searching…',
  noMatches: 'No matches',
  found: '{current} of {total} · on {pages} pages',
  previousMatch: 'Previous match',
  nextMatch: 'Next match',
  clear: 'Clear',
  done: 'Done',
  close: 'Close search',
};

/** The search bar's text in the interface language, `{name}` filled from `values`. */
export function s(key: keyof typeof zh, values: Record<string, string | number> = {}): string {
  const text = uiLanguage() === 'zh' ? zh[key] : en[key];
  return text.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? ''));
}
