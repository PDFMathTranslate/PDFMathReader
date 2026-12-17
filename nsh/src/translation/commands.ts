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
  paragraphKey,
  selectedParagraph,
  showTranslations,
  toggleParagraph,
} from './state';
import { uiLanguage } from '../shell/strings';
import { compareAvailable, openCompare } from './compare';
import { tr } from './strings';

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

/** Edit › Copy in comparison mode (Electron's `copyHoveredParagraph`): copies the paragraph
 * under the pointer as it shows, translation or original. Resolves `false` when no paragraph
 * is hovered, so the caller can copy the selection instead. */
export async function copyHoveredParagraph(): Promise<boolean> {
  const hovered = untracked(hoveredParagraph);
  if (!hovered || untracked(preferences).interactionMode !== 'comparison') return false;
  const translated = !untracked(flippedParagraphs).has(paragraphKey(hovered));
  await Clipboard.writeText(translated ? hovered.translation : hovered.original);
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

export function setTranslationMode(mode: TranslationMode): void {
  setPreference('translationMode', mode);
}

const zh = () => uiLanguage() === 'zh';

/** The Translation menu's commands, Electron's `translation-menu` in order. */
export const translationCommands: TranslationCommand[] = [
  {
    id: 'translation-all-pages',
    label: () => (zh() ? '翻译此文档的所有页面' : 'Translate All Pages for This Document'),
    run: translateAllPages,
  },
  {
    id: 'translation-stop-all-tasks',
    label: () => (zh() ? '停止所有进行中的任务' : 'Stop All Tasks in Progress'),
    enabled: () => !tasksStopped(),
    run: stopAllTasks,
  },
  {
    id: 'translation-resume-tasks',
    label: () => (zh() ? '继续翻译' : 'Resume Translation'),
    enabled: tasksStopped,
    run: resumeTasks,
  },
  {
    id: 'translation-force-retranslate',
    label: () => (zh() ? '强制重新翻译' : 'Force Retranslate'),
    enabled: () => showTranslations(),
    run: () => void forceRetranslateShownPages(),
  },
  {
    id: 'translation-comparison-mode',
    label: () => (zh() ? '对照模式' : 'Comparison Mode'),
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
