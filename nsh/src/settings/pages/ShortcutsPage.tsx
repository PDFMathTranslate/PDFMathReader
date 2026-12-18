import { keymap, signal, Text, View, type ViewRef } from 'nsh';
import { colors } from '../../shell/theme';
import { Button, Muted, palette, Row, Section } from '../controls';
import {
  bindingOverrides,
  keystrokeOf,
  recordingShortcut,
  restoreShortcut,
  resetShortcuts,
  setShortcut,
  type ShortcutEntry,
  shortcutInUseBy,
  shortcutGroups,
} from '../shortcuts';
import { st } from '../strings';

/** A keystroke as the menus show it (⌘⇧T), for each key of an entry. */
function keysLabel(keys: string[], range = false): string {
  return keys.map((key) => keymap.label(key)).join(range ? ' – ' : ' / ');
}

/** Why the last change was refused, above the list. */
const refusal = signal('');

/** Makes a change; a refused one is explained as Electron's `showError` does. */
function attempt(change: () => void): void {
  refusal.set('');
  recordingShortcut.set(null);
  try {
    change();
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const other = shortcutInUseBy(message);
    refusal.set(
      /already|reserved/i.test(message)
        ? st('shortcutConflict') + (other ? ` ${other}` : '')
        : st('shortcutError'),
    );
  }
}

/** One of the buttons beside a binding. */
function Action(props: { id: string; label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Button
      testID={props.id}
      label={props.label}
      disabled={props.disabled}
      onPress={props.onPress}
    />
  );
}

/** An editable shortcut, as Electron's `ShortcutSettings` records one: a press starts recording
 * (the menus give up their shortcuts meanwhile), the next keystroke is saved and Escape cancels. */
function ShortcutField(props: { entry: ShortcutEntry }) {
  const id = props.entry.id!;
  const recording = () => recordingShortcut() === id;
  const changed = () => Object.hasOwn(bindingOverrides(), id);
  let field: ViewRef | undefined;
  return (
    <View class="flex-row items-center" style={{ gap: 6 }}>
      <View
        role="button"
        focusable
        captureKeys={recording() ? 'all' : 'none'}
        ref={(node: ViewRef) => (field = node)}
        testID={`shortcut-${id}`}
        accessibilityLabel={props.entry.label}
        accessibilityState={{ selected: recording() }}
        onPress={() => {
          refusal.set('');
          recordingShortcut.set(recording() ? null : id);
          if (recording()) field?.focus();
        }}
        onFocusOut={() => recording() && recordingShortcut.set(null)}
        onKeyDown={(event) => {
          if (!recording()) return;
          const mods = event.modifiers;
          const bare = !mods.platform && !mods.control && !mods.alt && !mods.shift;
          if (event.key === 'Escape' && bare) {
            recordingShortcut.set(null);
            return;
          }
          if (/^(Meta|Control|Alt|Shift|Dead|Unidentified)$/.test(event.key)) return;
          const keystroke = keystrokeOf(event);
          attempt(() => setShortcut(id, keystroke ?? event.key));
        }}
        class="items-center justify-center rounded-[7px] corner-squircle"
        style={{
          minWidth: 96,
          height: 24,
          paddingHorizontal: 8,
          borderWidth: 1,
          borderColor: recording() ? colors.accent : palette().border,
          backgroundColor: palette().control,
        }}
      >
        <Text
          style={{
            fontSize: 12,
            color: recording() ? colors.accent : colors.text,
            fontVariant: ['tabular-nums'],
          }}
        >
          {recording()
            ? st('shortcutRecording')
            : props.entry.keys.length
              ? keysLabel(props.entry.keys)
              : st('shortcutUnassigned')}
        </Text>
      </View>
      <Action
        id={`shortcut-clear-${id}`}
        label={st('shortcutClear')}
        disabled={!props.entry.keys.length}
        onPress={() => attempt(() => setShortcut(id, null))}
      />
      <Action
        id={`shortcut-reset-${id}`}
        label={st('shortcutReset')}
        disabled={!changed()}
        onPress={() => attempt(() => restoreShortcut(id))}
      />
    </View>
  );
}

/** Electron's Keyboard Shortcuts page: every menu command's shortcut, grouped as the menus are,
 * each changeable. */
export function ShortcutsPage() {
  const anyChanged = () => Object.keys(bindingOverrides()).length > 0;
  return (
    <>
      <View class="flex-row items-center" style={{ gap: 12 }}>
        <View class="flex-1">
          <Muted>{st('shortcutsEditHint')}</Muted>
        </View>
        <Button
          testID="shortcuts-reset-all"
          label={st('shortcutResetAll')}
          disabled={!anyChanged()}
          onPress={() => attempt(resetShortcuts)}
        />
      </View>
      <If when={refusal()}>
        <Text role="alert" testID="shortcut-error" style={{ fontSize: 13, color: '#d70015' }}>
          {refusal()}
        </Text>
      </If>
      {shortcutGroups().map((group) => (
        <Section title={group.title}>
          {group.entries.map((entry) => (
            <Row label={entry.label}>
              <If
                when={entry.id}
                else={
                  <Text
                    testID={`shortcut-${entry.keys[0]}`}
                    style={{ fontSize: 13, color: colors.secondary, fontVariant: ['tabular-nums'] }}
                  >
                    {keysLabel(entry.keys, entry.range)}
                  </Text>
                }
              >
                <ShortcutField entry={entry} />
              </If>
            </Row>
          ))}
        </Section>
      ))}
    </>
  );
}
