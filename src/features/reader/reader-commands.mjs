import { paraphrasePrompt } from '../../../shared/reader/ai-paraphrase.mjs';
import { requestGlossaryTerm } from '../settings/quick-glossary.mjs';
import { annotationExportName, formatAnnotations } from '../annotations/annotation-export.mjs';
import { selectionSearchQuery } from '../search/document-search.mjs';
import { menuLabel } from '../../../shared/i18n/menu.mjs';
import { t, uiLanguage } from '../../i18n/index.mjs';
import { shortcutAction, effectiveShortcutBindings } from '../../../shared/commands/shortcuts.mjs';
import { initializeShortcutState, shortcutOverrides } from './shortcut-state.mjs';
import { nextTick } from 'vue';

const COMPARE_PASSTHROUGH = new Set([
  'compare-translations',
  'preferences',
  'settings',
  'open',
  'close-document',
]);

export function createReaderCommands({
  session,
  translationState,
  preferences,
  motion,
  shell,
  view,
  search,
  annotations,
  actions,
}) {
  initializeShortcutState();
  function readerAction(action, selectionText) {
    if (action === 'companion-lock') {
      actions.rootActions.notifyCopy(
        typeof selectionText === 'string' && selectionText.trim()
          ? selectionText
          : t('reader.documentOpenOnAnotherDevice'),
        5000,
      );
      return;
    }
    if (action === 'companion-save-failed') {
      actions.rootActions.notifyCopy(
        typeof selectionText === 'string' && selectionText.trim()
          ? selectionText
          : t('reader.documentSaveFailedWhileOpen'),
        6000,
      );
      return;
    }
    if (action === 'glossary-selection') {
      requestGlossaryTerm(selectionText);
      return;
    }
    if (action === 'chat-selection' || action === 'paraphrase-selection') {
      const text = typeof selectionText === 'string' ? selectionText.trim() : '';
      if (!text) return;
      void (async () => {
        try {
          if (!window.previewAnnotations?.handover) throw Error(t('annotations.desktopAIOnly'));
          const result = await window.previewAnnotations.handover(
            action === 'paraphrase-selection' ? paraphrasePrompt(text) : text,
          );
          if (result.cancelled) return;
          actions.rootActions.notifyCopy(
            result.delivery === 'prefilled'
              ? t('annotations.aiHandoverPrefilled', { client: result.client })
              : result.delivery === 'pasted'
                ? t('annotations.aiHandoverPasted', { client: result.client })
                : t('annotations.aiHandoverCopied', { client: result.client }),
            4500,
          );
        } catch (error) {
          actions.rootActions.notifyCopy(error.message || t('annotations.aiChatOpenFailed'), 4500);
        }
      })();
      return;
    }
    if (action === 'copy-email') {
      const email = typeof selectionText === 'string' ? selectionText.trim() : '';
      if (!email) return;
      void (async () => {
        try {
          if (window.previewClipboard) await window.previewClipboard.writeText(email);
          else await window.navigator.clipboard.writeText(email);
          actions.rootActions.notifyCopy(`${t('copy.emailCopied')}\n${email}`, 2500);
        } catch {
          actions.rootActions.notifyCopy(t('copy.failed'));
        }
      })();
      return;
    }
    if (action.startsWith('export-annotations:')) {
      if (shell.settingsWindowMode || !annotations?.annotations.value.length) return;
      void exportAnnotations(action.slice(19));
      return;
    }
    if (action === 'translate-all-pages') {
      if (!session.pages.value.length || shell.settingsWindowMode) return;
      view.showTranslations.value = true;
      void actions.translationQueue.translateAllDocumentPages();
      return;
    }
    if (action === 'stop-all-tasks') {
      if (!session.pages.value.length || shell.settingsWindowMode) return;
      preferences.automatic.value = false;
      actions.tocGeneration.cancelTocGeneration();
      actions.documentLifecycle.cancel();
      actions.canvasRendering.renderPages();
      return;
    }
    if (action === 'force-retranslate') {
      if (!session.pages.value.length || shell.settingsWindowMode) return;
      translationState.forceRetranslation = true;
      preferences.automatic.value = true;
      view.showTranslations.value = true;
      actions.mathTranslation.resetTranslations(true);
      actions.readerScroll.settle();
      return;
    }
    if (action === 'menu-option') {
      actions.nativeMenuOptions.applyMenuOption(selectionText);
      return;
    }
    if (action.startsWith('page-edit:')) {
      void actions.rootActions.editDocumentPages(action.slice(10));
      return;
    }
    if (action === 'compare-translations') {
      if (
        !shell.settingsWindowMode &&
        session.pages.value.length &&
        preferences.translationCompareEnabled.value
      )
        actions.translationCompare.toggleCompare();
      return;
    }
    if (action === 'generate-toc') {
      if (!shell.settingsWindowMode) void actions.tocGeneration.startTocGeneration();
      return;
    }
    if (action === 'crop:interactive') {
      if (session.pages.value.length && !shell.settingsWindowMode)
        window.dispatchEvent(new Event('reader:adjust-crop'));
      return;
    }
    if (action === 'crop:apply') {
      void actions.readingPosition.applyCrop(selectionText);
      return;
    }
    if (action.startsWith('crop:')) {
      void actions.readingPosition.changeCrop(action);
      return;
    }
    if (action === 'search-selection') {
      const query = selectionSearchQuery(selectionText);
      if (query && session.pages.value.length) {
        search.searchQuery.value = query;
        void actions.rootActions.openSearch().then(actions.rootActions.scheduleSearch);
      }
      return;
    }
    if (action.startsWith('layout:')) view.direction.value = action.split(':')[1];
    else if (action.startsWith('columns:')) view.columns.value = Number(action.split(':')[1]);
    else if (action === 'close-document') {
      if (shell.settingsWindowMode) actions.settingsNavigation.closeSettingsWindow();
      else void actions.documentLifecycle.closeDocument(true);
    } else if (action === 'recents') {
      if ((session.pages.value.length || session.loading.value) && window.previewWindow?.new)
        void window.previewWindow.new();
      else void actions.documentLifecycle.closeDocument();
    } else if (action === 'preferences') actions.settingsNavigation.openSettings();
    else if (action === 'copy-paragraph') void actions.rootActions.copyHoveredParagraph();
    else if (action === 'search') void actions.rootActions.openSearch();
    else if (action === 'open') shell.fileInput.value?.click();
    else if (action === 'translation') {
      actions.rootActions.setTranslationView(!view.showTranslations.value);
    } else if (action === 'zoom-in') actions.readerZoom.changeZoom(0.1);
    else if (action === 'zoom-out') actions.readerZoom.changeZoom(-0.1);
    else if (action === 'page-previous') {
      if (session.pages.value.length) actions.pageNavigation.step(-1);
    } else if (action === 'page-next') {
      if (session.pages.value.length) actions.pageNavigation.step(1);
    } else if (action === 'page-first' || action === 'page-last') {
      if (session.pages.value.length)
        actions.pageNavigation.go(action === 'page-first' ? 1 : session.pages.value.length, {
          animate: true,
        });
    } else if (action === 'sidebar') {
      if (session.pages.value.length) actions.readerFit.toggleSidebar();
    } else if (action === 'annotations') {
      if (session.pages.value.length) shell.showAnnotations.value = !shell.showAnnotations.value;
    } else if (action === 'settings') {
      if (shell.settingsWindowMode) actions.settingsNavigation.openSettings();
      else
        shell.settings.value
          ? (shell.settings.value = false)
          : actions.settingsNavigation.openSettings();
    } else if (action === 'language' || action === 'kernel')
      actions.settingsNavigation.openSettings(action);
    else if (action === 'fit-width' || action === 'fit-height') {
      if (session.pages.value.length) {
        actions.readerZoom.chooseFit(action === 'fit-width' ? 'width' : 'height');
        actions.rootActions.notifyCopy(
          menuLabel(action === 'fit-width' ? 'Fit Width' : 'Fit Height', uiLanguage.value),
        );
      }
    } else if (action.startsWith('percent:'))
      actions.pageNavigation.go(
        Math.max(1, Math.ceil((session.pages.value.length * Number(action.split(':')[1])) / 100)),
      );
  }

  async function exportAnnotations(format) {
    try {
      const title = session.title.value.replace(/^TEST — /, '');
      const text = formatAnnotations(annotations.annotations.value, {
        format,
        outline: shell.documentOutline.value,
        title,
      });
      const name = annotationExportName(title, format);
      if (window.previewAnnotations?.export) {
        const saved = await window.previewAnnotations.export({ text, name, format });
        if (saved)
          actions.rootActions.notifyCopy(menuLabel('Annotations Exported', uiLanguage.value));
        return;
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      actions.rootActions.notifyCopy(error.message || t('reader.exportAnnotationsFailed'), 4500);
    }
  }

  function keyboard(e) {
    if (e.defaultPrevented) return;
    if (['win32', 'linux'].includes(shell.platform) && e.key === 'F10') {
      e.preventDefault();
      actions.rootActions.revealHeader();
      void shell.windowsMenu.value?.toggle();
      return;
    }
    const editable =
      actions.readerPopovers.editableTarget(e.target) ||
      actions.readerPopovers.editableTarget(document.activeElement);
    // The comparison view owns scrolling keys; only window-level commands pass through.
    if (actions.translationCompare.compareOpen.value) {
      if (e.key === 'Escape') {
        e.preventDefault();
        actions.translationCompare.closeCompare();
        return;
      }
      const action = shortcutAction(
        shell.platform,
        {
          type: 'keyDown',
          key: e.key,
          code: e.code,
          meta: e.metaKey,
          control: e.ctrlKey,
          alt: e.altKey,
          shift: e.shiftKey,
        },
        shortcutOverrides.value,
      );
      if (action && COMPARE_PASSTHROUGH.has(action) && !editable) {
        e.preventDefault();
        readerAction(action);
      }
      return;
    }
    if (
      motion.referenceReturn.value &&
      !editable &&
      e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      !e.shiftKey &&
      e.key === 'Backspace'
    ) {
      e.preventDefault();
      void actions.referenceNavigation.returnFromReference();
      return;
    }
    if (
      [
        'ArrowDown',
        'ArrowUp',
        'ArrowLeft',
        'ArrowRight',
        'PageDown',
        'PageUp',
        'Home',
        'End',
        ' ',
      ].includes(e.key) &&
      !editable
    )
      actions.rootActions.immersiveIntent(e);
    if (
      preferences.interactionMode.value === 'comparison' &&
      (shell.platform === 'darwin' ? e.metaKey : e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      e.key.toLowerCase() === 'c'
    ) {
      if (editable) return;
      e.preventDefault();
      void actions.rootActions.copyHoveredParagraph();
      return;
    }
    if (e.key === 'Escape') {
      actions.rootActions.closeSearch();
      actions.readerPopovers.dismissPopovers();
      return;
    }
    const action = shortcutAction(
      shell.platform,
      {
        type: 'keyDown',
        key: e.key,
        code: e.code,
        meta: e.metaKey,
        control: e.ctrlKey,
        alt: e.altKey,
        shift: e.shiftKey,
      },
      shortcutOverrides.value,
    );
    if (action && action !== 'close-window' && !editable) {
      e.preventDefault();
      readerAction(action);
    }
  }

  function headerDoubleClick(event) {
    if (
      !['win32', 'linux'].includes(shell.platform) ||
      !shell.desktopWindow ||
      shell.immersiveHeaderHidden.value
    )
      return;
    if (
      event.target.closest(
        'button,input,select,a,fluent-button,.windows-menu,.windows-window-controls,.toolbar-actions',
      )
    )
      return;
    void shell.desktopWindow.maximize();
  }

  function toolbarHint(description, key) {
    const id = {
      F: 'search',
      R: 'translation',
      B: 'sidebar',
      ',': 'settings',
      K: 'kernel',
      L: 'language',
      '−': 'zoom-out',
      '-': 'zoom-out',
      '=': 'zoom-in',
    }[key];
    const bindings = effectiveShortcutBindings(shell.platform, shortcutOverrides.value);
    const accelerator = id ? bindings[id]?.[0] : null;
    if (!accelerator) return description;
    const label =
      shell.platform === 'darwin'
        ? accelerator
            .replace(/CommandOrControl|Command/g, '⌘')
            .replace(/Control|Ctrl/g, '⌃')
            .replace(/Alt/g, '⌥')
            .replace(/Shift/g, '⇧')
            .replace(/\+/g, '')
        : accelerator.replace(/CommandOrControl/g, 'Ctrl');
    return `${description} (${label})`;
  }

  function modeKeys(e) {
    const modes = shell.translationModes;
    let i = modes.findIndex((m) => m.id === preferences.translationMode.value);
    if (e.key === 'Home') i = 0;
    else if (e.key === 'End') i = modes.length - 1;
    else if (e.key === 'ArrowLeft') i = Math.max(0, i - 1);
    else if (e.key === 'ArrowRight') i = Math.min(modes.length - 1, i + 1);
    else return;
    if (!modes.length) return;
    e.preventDefault();
    const group = e.currentTarget;
    preferences.translationMode.value = modes[i].id;
    nextTick(() => group?.querySelector('.macvue-segment[data-state="on"]')?.focus());
  }
  return { readerAction, keyboard, headerDoubleClick, toolbarHint, modeKeys };
}
