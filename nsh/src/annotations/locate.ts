import { untracked } from 'nsh';
import { jumpWithReturn } from '../navigation/history';
import { goToPage } from '../session';
import { preferences, setPreference } from '../settings/preferences';
import { showTranslations } from '../translation/state';
import { focusAnnotation } from './gesture';
import { type Annotation, annotations, annotationsVisible, commentReader, toolbar } from './state';

/** Whether the kernel and language in use drew the translation annotation `item` is on
 * (Electron's `ownsTranslationGeometry`). */
function onShownTranslation(item: Annotation): boolean {
  if (item.origin !== 'translation') return false;
  const { engine, targetLanguage } = untracked(preferences);
  const version = (item as { translationVersion?: { engine?: string } }).translationVersion;
  return (
    (!version?.engine || version.engine === engine) &&
    (!item.language || item.language === targetLanguage)
  );
}

/** Opens annotation `item` as a click on it does: a highlight's toolbar, or a comment's popover
 * (Electron's `activate`). */
export function activateAnnotation(item: Annotation): void {
  const { docId } = untracked(annotations);
  if (!docId) return;
  focusAnnotation(item.id);
  if (item.kind === 'comment') {
    toolbar.set(null);
    commentReader.set(item.id);
    return;
  }
  commentReader.set(null);
  toolbar.set({
    docId,
    page: item.page,
    rects: item.rects,
    text: item.text,
    highlightId: item.id,
  });
}

/** Goes to annotation `item` from the sidebar, as Electron's `locateAnnotation`: in reading mode
 * with annotations shown, on the text it was made on (the translation or the original), its first
 * line 35 % down the pages; then opens it. ⌘⌫ goes back. */
export function locateAnnotation(item: Annotation): void {
  jumpWithReturn(item.page, () => {
    if (untracked(preferences).interactionMode !== 'reading')
      setPreference('interactionMode', 'reading');
    annotationsVisible.set(true);
    const translated = onShownTranslation(item);
    showTranslations.set(translated);
    const rect =
      item.origin === 'translation' && !translated
        ? (item.sourceRect ?? item.rects[0])
        : item.rects[0];
    goToPage(item.page, rect?.y, rect?.x);
  });
  activateAnnotation(item);
}
