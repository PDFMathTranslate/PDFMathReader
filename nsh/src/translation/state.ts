import { signal } from 'nsh';

/** Show translated (true) or original (false) text; toolbar ⌘R. */
export const showTranslations = signal(true);
/** Pages being translated right now, for the toolbar's progress ring. */
export const translatingPages = signal(0);
