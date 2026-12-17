import { computed, signal, untracked } from 'nsh';
import type { EngineId } from '../backend';
import { preferences, setPreference } from '../settings/preferences';
import { localize } from '../i18n/localize';
import { activeEngine, engineSelectable, refreshEngines } from './engines';

const words = {
  en: {
    failed: 'Translation failed.',
    ignoreDocument: 'Don’t prompt again for this document',
    retry: 'Retry',
    mode: 'Mode',
    shortcut: 'Show kernel switching shortcut in toolbar',
  },
  zh: {
    failed: '翻译失败。',
    ignoreDocument: '以后不要提示本文档',
    retry: '重试',
    mode: '模式',
    shortcut: '在工具栏显示内核切换快捷方式',
  },
};

/** `words` in the interface language. */
const wordsNow = localize('translation/kernelFailure', words.zh, words.en);

/** The kernel failure popover's and kernel shortcut's words. */
export function kernelFailureText(key: keyof (typeof words)['en']): string {
  return wordsNow()[key];
}

/** A Python kernel's last failure: Electron's `kernelFailure`. */
export interface KernelFailure {
  engine: EngineId;
  message: string;
  docId: string;
}

export const kernelFailure = signal<KernelFailure | null>(null);
/** Electron's `kernelIgnored`: a press outside the popover hides it for five minutes. */
const ignoredUntil = signal(0);
const now = signal(Date.now());
let ignoreTimer: ReturnType<typeof setTimeout> | undefined;
const retryHandlers = new Set<() => void>();

/** The key `translationErrorDismissals` keeps for a document, as Electron's
 * `translation-error-dismissed:<id>`. */
export function dismissalKey(docId: string): string {
  return `translation-error-dismissed:${docId}`;
}

/** Electron's `reportKernelFailure`: a page the chosen Python kernel could not translate. */
export function reportKernelFailure(engine: EngineId, message: string, docId: string): void {
  if (!message || engine === 'pdf_inspector' || engine !== untracked(activeEngine)) return;
  kernelFailure.set({ engine, message, docId });
}

/** Electron's `kernelErrorVisible`: a failure of the kernel in use, not ignored for now and not
 * dismissed for its document. */
export const kernelErrorVisible = computed(() => {
  const failure = kernelFailure();
  return (
    !!failure &&
    failure.engine === activeEngine() &&
    now() >= ignoredUntil() &&
    !preferences().translationErrorDismissals.includes(dismissalKey(failure.docId))
  );
});

/** Electron's `dismissKernelFailureFromDocument`: hidden for five minutes. */
export function ignoreKernelFailureForNow(): void {
  clearTimeout(ignoreTimer);
  ignoredUntil.set(Date.now() + 5 * 60 * 1000);
  now.set(Date.now());
  ignoreTimer = setTimeout(() => now.set(Date.now()), 5 * 60 * 1000);
}

/** Electron's `ignoreKernelFailure`: never shown again for this document; the key is saved in
 * `translationErrorDismissals`. */
export function ignoreKernelFailure(): void {
  const failure = untracked(kernelFailure);
  if (!failure) return;
  const key = dismissalKey(failure.docId);
  const saved = untracked(preferences).translationErrorDismissals;
  if (!saved.includes(key)) setPreference('translationErrorDismissals', [...saved, key]);
}

/** Lets the scheduler retry the pages that failed when the user presses Retry. */
export function onKernelRetry(handler: () => void): () => void {
  retryHandlers.add(handler);
  return () => retryHandlers.delete(handler);
}

/** Electron's `recoverKernel`: clears the failure, checks the kernels again and, while the
 * kernel is available, translates the failed pages again. */
export async function retryKernel(): Promise<void> {
  const failure = untracked(kernelFailure);
  kernelFailure.set(null);
  clearTimeout(ignoreTimer);
  ignoredUntil.set(0);
  await refreshEngines();
  if (failure && engineSelectable(failure.engine)) for (const handler of retryHandlers) handler();
}
