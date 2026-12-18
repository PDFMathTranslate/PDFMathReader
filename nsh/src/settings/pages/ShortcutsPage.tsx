import { keymap, signal, Text, View, type ViewRef } from 'nsh';
import { colors } from '../../shell/theme';
import { Button, Muted, palette, Row, Section } from '../controls';
import { general } from '../general-actions';
import {
  KEYS,
  keystrokeOf,
  recordingShortcut,
  resetShortcuts,
  setShortcut,
  type ShortcutEntry,
  shortcutConflict,
  shortcutGroups,
} from '../shortcuts';
import { st } from '../strings';

/** A keystroke as the menus show it (⌘⇧T), for each key of an entry. */
function keysLabel(keys: string[], range = false): string {
  return keys.map((key) => keymap.label(key)).join(range ? ' – ' : ' / ');
}

/** An editable shortcut, as Electron's `ShortcutSettings` records one: a press starts recording
 * (the menus give up their shortcuts meanwhile), the next shortcut keystroke is saved, Escape
 * cancels, Delete or Backspace alone restores the default. A keystroke another command uses is
 * refused with the other command's name. */
function ShortcutField(props: { entry: ShortcutEntry }) {
  const id = props.entry.id!;
  const recording = () => recordingShortcut() === id;
  const changed = () => general().shortcutBindings[id] !== undefined;
  const conflict = signal('');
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
          conflict.set('');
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
          if ((event.key === 'Backspace' || event.key === 'Delete') && bare) {
            setShortcut(id, null);
            recordingShortcut.set(null);
            return;
          }
          const keystroke = keystrokeOf(event);
          if (!keystroke) return;
          const other = shortcutConflict(id, keystroke);
          if (other) {
            conflict.set(st('shortcutConflict', { name: other.label }));
            return;
          }
          conflict.set('');
          setShortcut(id, keystroke);
          recordingShortcut.set(null);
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
            ? conflict() || st('shortcutRecording')
            : props.entry.keys.length
              ? keysLabel(props.entry.keys)
              : '—'}
        </Text>
      </View>
      <If when={changed()}>
        <View
          role="button"
          testID={`shortcut-reset-${id}`}
          accessibilityLabel={`${st('shortcutReset')} ${KEYS[id] ? keymap.label(KEYS[id]) : '—'}`}
          onPress={() => setShortcut(id, null)}
          class="items-center justify-center rounded-full"
          style={{ width: 18, height: 18, backgroundColor: palette().hover }}
        >
          <Text style={{ fontSize: 11, color: colors.secondary }}>↺</Text>
        </View>
      </If>
    </View>
  );
}

/** Electron's Keyboard Shortcuts page: every menu command's shortcut, grouped as the menus are,
 * each changeable; the search keys and Go to 10 %–100 % stay fixed. */
export function ShortcutsPage() {
  const anyChanged = () => Object.keys(general().shortcutBindings).length > 0;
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
          onPress={resetShortcuts}
        />
      </View>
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
