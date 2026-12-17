import { colorScheme, type JSX, signal, Text, untracked, View, windowSize } from 'nsh';
import { Dialog, Input } from 'nsh/base';
import { PopUp } from '../settings/controls';
import { LANGUAGES, preferences } from '../settings/preferences';
import { addGlossaryTerm, normalizeGlossaryTerm } from '../settings/sections/GlossarySection';
import { colors } from '../shell/theme';
import { CompareView } from './CompareView';
import { statusDialog, translationStatuses } from './status';
import { engineLabel, tr } from './strings';

/** Electron's macOS dialog colours (`.quick-glossary-dialog`, `.recent-status-dialog`). */
const palette = () =>
  colorScheme() === 'dark'
    ? {
        card: '#2c2c2e',
        text: '#f5f5f7',
        secondary: 'rgba(245,245,247,0.68)',
        edge: 'rgba(255,255,255,0.08)',
        control: '#3a3a3c',
      }
    : {
        card: '#f5f5f7',
        text: '#1d1d1f',
        secondary: 'rgba(29,29,31,0.68)',
        edge: 'rgba(0,0,0,0.08)',
        control: '#ffffff',
      };

function DialogButton(props: {
  testID: string;
  label: string;
  onPress: () => void;
  prominent?: boolean;
  disabled?: boolean;
}) {
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      class="items-center justify-center"
      hoverStyle={{ opacity: 0.88 }}
      style={{
        minHeight: 28,
        minWidth: 72,
        paddingHorizontal: 14,
        borderRadius: 7,
        borderWidth: props.prominent ? 0 : 1,
        borderColor: palette().edge,
        backgroundColor: props.prominent ? colors.accent : palette().control,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          fontWeight: props.prominent ? '600' : '400',
          color: props.prominent ? '#ffffff' : palette().text,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

/** A centred dialog card of `width` points over a dimmed window. */
function Card(props: {
  testID: string;
  label: string;
  width: number;
  onClose: () => void;
  children: JSX.Element;
}) {
  return (
    <Dialog
      open
      animation="none"
      onOpenChange={({ open }) => !open && props.onClose()}
      accessibilityLabel={props.label}
      backdropStyle={{ backgroundColor: 'rgba(0,0,0,0.3)' }}
      style={{
        position: 'absolute',
        left: Math.max(12, (windowSize().width - props.width) / 2),
        top: Math.max(40, windowSize().height * 0.22),
        width: props.width,
        backgroundColor: 'transparent',
      }}
    >
      <View
        testID={props.testID}
        style={{
          gap: 12,
          paddingHorizontal: 22,
          paddingVertical: 20,
          borderRadius: 16,
          borderWidth: 1,
          borderColor: palette().edge,
          backgroundColor: palette().card,
          boxShadow: '0 24px 72px rgba(0,0,0,0.27), 0 4px 16px rgba(0,0,0,0.13)',
        }}
      >
        {props.children}
      </View>
    </Dialog>
  );
}

/** The term the Quick Glossary dialog opens with, or `null` while it is closed. */
export const quickGlossaryRequest = signal<string | null>(null);

/** Edit › Add to Translation Glossary… (and the reader's context menu over a selection):
 * Electron's `requestGlossaryTerm`. Opens the Quick Glossary dialog with `text` as the source
 * term; nothing happens for empty text. */
export function openQuickGlossary(text: string): void {
  const source = normalizeGlossaryTerm(text);
  if (source) quickGlossaryRequest.set(source);
}

const NEW_GLOSSARY = '__new_glossary__';

/** Electron's `QuickGlossaryDialog.vue`: the source term (editable), its target, and the
 * glossary it goes into (the first enabled one, or a new one named "source → target
 * language"). Saving a source the glossary has replaces its target, as the warning says. */
function QuickGlossaryDialog(props: { source: string }) {
  const source = signal(props.source);
  const libraries = () => preferences().glossaries;
  const libraryId = signal(
    untracked(libraries).find((library) => library.enabled)?.id ?? NEW_GLOSSARY,
  );
  const existing = () =>
    libraries()
      .find((library) => library.id === libraryId())
      ?.entries.find(
        (entry) => normalizeGlossaryTerm(entry.source) === normalizeGlossaryTerm(source()),
      );
  const target = signal(untracked(existing)?.target ?? '');
  const error = signal('');
  const close = () => quickGlossaryRequest.set(null);
  const save = () => {
    try {
      const prefs = untracked(preferences);
      const name = (language: string, fallback: string) =>
        LANGUAGES.some((entry) => entry.name === language) ? language : fallback;
      addGlossaryTerm(
        source(),
        target(),
        libraryId() === NEW_GLOSSARY ? '' : libraryId(),
        `${name(prefs.sourceLanguage, tr('defaultSource'))} → ${name(prefs.targetLanguage, tr('defaultTarget'))}`,
      );
      close();
    } catch (reason) {
      error.set(reason instanceof Error ? reason.message : String(reason));
    }
  };
  const field = (testID: string, label: string, value: () => string, set: (v: string) => void) => (
    <View style={{ gap: 4 }}>
      <Text style={{ fontSize: 12, color: palette().secondary }}>{label}</Text>
      <Input
        testID={testID}
        value={value()}
        accessibilityLabel={label}
        maxLength={500}
        autoFocus={testID === 'glossary-target'}
        onChange={(event) => set(event.value)}
        onSubmit={save}
        style={{
          height: 28,
          paddingHorizontal: 8,
          borderRadius: 7,
          borderWidth: 1,
          borderColor: palette().edge,
          backgroundColor: palette().control,
          fontSize: 13,
          color: palette().text,
        }}
      />
    </View>
  );
  return (
    <Card testID="quick-glossary" label={tr('glossaryTitle')} width={400} onClose={close}>
      <Text role="header" style={{ fontSize: 15, fontWeight: '600', color: palette().text }}>
        {tr('glossaryTitle')}
      </Text>
      <Text style={{ fontSize: 13, color: palette().secondary }}>{tr('glossaryHint')}</Text>
      {field('glossary-source', tr('sourceTerm'), source, (value) => source.set(value))}
      {field('glossary-target', tr('targetTerm'), target, (value) => target.set(value))}
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 12, color: palette().secondary }}>{tr('glossary')}</Text>
        <PopUp
          testID="glossary-library"
          label={tr('glossary')}
          width={356}
          value={libraryId()}
          items={[
            ...libraries().map((library) => ({
              value: library.id,
              title: `${library.name || tr('unnamedGlossary')}${library.enabled ? '' : tr('disabledSuffix')}`,
            })),
            { value: NEW_GLOSSARY, title: tr('newGlossary') },
          ]}
          onChange={(value) => libraryId.set(value)}
        />
      </View>
      <If when={existing()}>
        <Text testID="glossary-replace" style={{ fontSize: 12, color: palette().secondary }}>
          {tr('replaceWarning')}
        </Text>
      </If>
      <If when={error()}>
        <Text testID="glossary-error" role="alert" style={{ fontSize: 12, color: '#d70015' }}>
          {error()}
        </Text>
      </If>
      <View class="flex-row justify-end" style={{ gap: 8 }}>
        <DialogButton testID="glossary-cancel" label={tr('cancel')} onPress={close} />
        <DialogButton
          testID="glossary-save"
          label={tr('save')}
          prominent
          disabled={!source().trim() || !target().trim()}
          onPress={save}
        />
      </View>
    </Card>
  );
}

function languageLabel(name: string): string {
  return LANGUAGES.find((entry) => entry.name === name)?.label ?? name;
}

/** Electron's `RecentTranslationStatus.vue`: the document's last recorded translation
 * snapshot, or that none was recorded. */
function StatusDialog(props: { docId: string; name: string }) {
  const close = () => statusDialog.set(null);
  const status = () => translationStatuses()[props.docId];
  const row = (label: string, value: string | number, testID: string) => (
    <View class="flex-row justify-between" style={{ gap: 12 }}>
      <Text style={{ fontSize: 13, color: palette().secondary }}>{label}</Text>
      <Text testID={testID} style={{ fontSize: 13, color: palette().text }}>
        {String(value)}
      </Text>
    </View>
  );
  return (
    <Card testID="translation-status" label={tr('recentTitle')} width={420} onClose={close}>
      <Text role="header" style={{ fontSize: 15, fontWeight: '600', color: palette().text }}>
        {tr('recentTitle')}
      </Text>
      <Text style={{ fontSize: 13, fontWeight: '600', color: palette().text }}>{props.name}</Text>
      <If
        when={status()}
        else={
          <Text style={{ fontSize: 13, color: palette().secondary }}>{tr('recentUnknown')}</Text>
        }
      >
        {(value) => (
          <View style={{ gap: 6 }}>
            <Text style={{ fontSize: 13, color: palette().secondary }}>{tr('recentSnapshot')}</Text>
            {row(tr('total'), value().totalPages, 'status-total')}
            {row(tr('completed'), value().completedPages, 'status-completed')}
            {row(tr('partial'), value().partialPages, 'status-partial')}
            {row(
              tr('pending'),
              Math.max(
                0,
                value().totalPages -
                  value().completedPages -
                  value().partialPages -
                  value().failedPages,
              ),
              'status-pending',
            )}
            {row(tr('failed'), value().failedPages, 'status-failed')}
            {row(tr('engine'), engineLabel(value().engine), 'status-engine')}
            {row(tr('language'), languageLabel(value().language), 'status-language')}
            {row(tr('updated'), new Date(value().updatedAt).toLocaleString(), 'status-updated')}
          </View>
        )}
      </If>
      <View class="flex-row justify-end">
        <DialogButton testID="status-close" label={tr('close')} prominent onPress={close} />
      </View>
    </Card>
  );
}

/** The translation workflow's window-level dialogs: Compare Translations, Quick Glossary and
 * a document's Translation Status. Mount once in the window, over everything else. */
export function TranslationDialogs() {
  return (
    <>
      <CompareView />
      <If when={quickGlossaryRequest()}>{(source) => <QuickGlossaryDialog source={source()} />}</If>
      <If when={statusDialog()}>
        {(request) => <StatusDialog docId={request().docId} name={request().name} />}
      </If>
    </>
  );
}
