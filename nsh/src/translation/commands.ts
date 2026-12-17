import { Clipboard, untracked } from 'nsh';
import { preferences, setPreference, type TranslationMode } from '../settings/preferences';
import {
  forceRetranslateShownPages,
  resumeTasks,
  stopAllTasks,
  tasksStopped,
  translateAllPages,
} from './scheduler';
import {
  flippedParagraphs,
  hoveredParagraph,
  hoveredMathBlock,
  paragraphKey,
  selectedParagraph,
  showTranslations,
  toggleParagraph,
} from './state';
import { localize } from '../i18n/localize';
import { compareAvailable, openCompare } from './compare';
import { tr } from './strings';
import { showToast } from '../shell/Toast';

/** The translation workflow's menu commands, for the app's Translation and View menus. Each
 * entry has the label in the interface language, an optional accelerator, whether it applies
 * now and its action. */
export interface TranslationCommand {
  id: string;
  label: () => string;
  accelerator?: string;
  enabled?: () => boolean;
  checked?: () => boolean;
  run: () => void;
}

/** View › Comparison Mode: paragraphs become buttons that switch between translation and
 * original (Settings › Interaction mode). */
export function toggleComparisonMode(): void {
  setPreference(
    'interactionMode',
    untracked(preferences).interactionMode === 'comparison' ? 'reading' : 'comparison',
  );
}

/** Edit › Copy in comparison mode (Electron's `copyHoveredParagraph`): copies the paragraph or
 * kernel block under the pointer as it shows, translation or original, and says so in the copy
 * toast. Resolves `false` when none is hovered, so the caller can copy the selection instead. */
export async function copyHoveredParagraph(): Promise<boolean> {
  if (untracked(preferences).interactionMode !== 'comparison') return false;
  const hovered = untracked(hoveredParagraph);
  const block = untracked(hoveredMathBlock);
  let text: string;
  if (hovered) {
    const translated = !untracked(flippedParagraphs).has(paragraphKey(hovered));
    text = translated ? hovered.translation : hovered.original;
  } else if (block) {
    text = untracked(flippedParagraphs).has(block.key) ? block.text : block.translation;
  } else return false;
  if (!text) return true;
  await Clipboard.writeText(text);
  showToast(tr('paragraphCopied'));
  return true;
}

/** Opens the details of the paragraph under the pointer (comparison mode). */
export function showHoveredParagraphDetails(): boolean {
  const hovered = untracked(hoveredParagraph);
  if (!hovered) return false;
  selectedParagraph.set(hovered);
  return true;
}

/** Switches the paragraph under the pointer between translation and original. */
export function toggleHoveredParagraph(): boolean {
  const hovered = untracked(hoveredParagraph);
  if (!hovered) return false;
  toggleParagraph(hovered);
  return true;
}

/** Translation › Force Retranslate, as Electron's `force-retranslate`: shows the translations
 * when they are hidden, then asks the service again for the pages on screen. */
function forceRetranslate(): void {
  if (untracked(showTranslations)) {
    void forceRetranslateShownPages();
    return;
  }
  showTranslations.set(true);
  setTimeout(() => void forceRetranslateShownPages(), 0);
}

export function setTranslationMode(mode: TranslationMode): void {
  setPreference('translationMode', mode);
}

const menuZh = {
  translateAll: '翻译此文档的所有页面',
  stopAll: '停止所有进行中的任务',
  resume: '继续翻译',
  forceRetranslate: '强制重新翻译',
  comparisonMode: '对照模式',
};

const menuEn: typeof menuZh = {
  translateAll: 'Translate All Pages for This Document',
  stopAll: 'Stop All Tasks in Progress',
  resume: 'Resume Translation',
  forceRetranslate: 'Force Retranslate',
  comparisonMode: 'Comparison Mode',
};

/** The Translation menu's own labels in the interface language. */
const menuWords = localize('translation/commands', menuZh, menuEn);

/** The Translation menu's commands, Electron's `translation-menu` in order. */
export const translationCommands: TranslationCommand[] = [
  {
    id: 'translation-all-pages',
    label: () => menuWords().translateAll,
    run: translateAllPages,
  },
  {
    id: 'translation-stop-all-tasks',
    label: () => menuWords().stopAll,
    enabled: () => !tasksStopped(),
    run: stopAllTasks,
  },
  {
    id: 'translation-resume-tasks',
    label: () => menuWords().resume,
    enabled: tasksStopped,
    run: resumeTasks,
  },
  {
    id: 'translation-force-retranslate',
    label: () => menuWords().forceRetranslate,
    run: forceRetranslate,
  },
  {
    id: 'translation-comparison-mode',
    label: () => menuWords().comparisonMode,
    checked: () => preferences().interactionMode === 'comparison',
    run: toggleComparisonMode,
  },
  {
    id: 'translation-paragraph-details',
    label: () => tr('details'),
    accelerator: 'mod+i',
    enabled: () => hoveredParagraph() !== null,
    run: () => void showHoveredParagraphDetails(),
  },
  {
    id: 'translation-compare',
    label: () => tr('compareMenu'),
    enabled: () => compareAvailable(),
    run: openCompare,
  },
];

export { openQuickGlossary } from './TranslationDialogs';
export { openTranslationStatus } from './status';
export { openCompare } from './compare';
