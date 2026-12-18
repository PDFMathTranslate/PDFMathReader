import { signal, Text, View } from 'nsh';
import { Input } from 'nsh/base';
import { localize } from '../../i18n/localize';
import { colors } from '../../shell/theme';
import { Button, Muted, palette, Row, Toggle } from '../controls';
import { type Glossary, preferences, setPreference } from '../preferences';

const words = {
  en: {
    heading: 'Terminology glossary',
    description:
      'Exact phrase matching is case sensitive. The longest match applies to new translations.',
    addLibrary: 'Add library',
    removeLibrary: 'Remove library',
    libraryName: 'Library name',
    enabled: 'Enabled',
    source: 'Source',
    target: 'Target',
    addEntry: 'Add term',
    removeEntry: 'Remove',
    newLibrary: 'New library',
    empty: 'No terminology libraries yet.',
    noEntries: 'No terms yet.',
    termLength: 'Source and target terms must contain between 1 and 500 characters.',
    libraryGone: 'This glossary is no longer available. Choose another glossary.',
    libraryFull: 'This glossary is full. Choose another glossary.',
  },
  zh: {
    heading: '术语表',
    description: '精确短语匹配区分大小写。最长匹配应用于新的翻译。',
    addLibrary: '添加术语库',
    removeLibrary: '移除术语库',
    libraryName: '术语库名称',
    enabled: '启用',
    source: '源短语',
    target: '目标短语',
    addEntry: '添加术语',
    removeEntry: '移除',
    newLibrary: '新术语库',
    empty: '还没有术语库。',
    noEntries: '还没有术语。',
    termLength: '源术语和目标术语须为 1 到 500 个字符。',
    libraryGone: '该术语表已不存在，请选择其他术语表。',
    libraryFull: '该术语表已满，请选择其他术语表。',
  },
};

/** `words` in the interface language. */
const wordsNow = localize('settings/sections/GlossarySection', words.zh, words.en);

const w = () => wordsNow();

function save(next: Glossary[]): void {
  setPreference('glossaries', next);
}

function update(id: string, change: (library: Glossary) => Glossary): void {
  save(preferences().glossaries.map((library) => (library.id === id ? change(library) : library)));
}

function newId(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return `glossary-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** Electron's `normalizeGlossaryTerm`: PDF selections break words with line breaks, tabs and
 * nonbreaking spaces. */
export function normalizeGlossaryTerm(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/** Electron's `addQuickGlossaryTerm`: puts `source` → `target` in the glossary `libraryId`
 * (a new one named `newLibraryName` when empty), replacing the term's target when it is there,
 * and enables that glossary. Throws with a message for the dialog when a term is empty or too
 * long, the glossary is gone or full. */
export function addGlossaryTerm(
  source: string,
  target: string,
  libraryId = '',
  newLibraryName = w().newLibrary,
): void {
  const term = { source: normalizeGlossaryTerm(source), target: normalizeGlossaryTerm(target) };
  if (!term.source || !term.target || term.source.length > 500 || term.target.length > 500)
    throw new Error(w().termLength);
  const libraries = preferences().glossaries.map((library) => ({
    ...library,
    entries: [...library.entries],
  }));
  let library = libraries.find((item) => item.id === libraryId);
  if (!library) {
    if (libraryId) throw new Error(w().libraryGone);
    library = { id: newId(), name: newLibraryName, enabled: true, entries: [] };
    libraries.push(library);
  }
  const at = library.entries.findIndex(
    (entry) => normalizeGlossaryTerm(entry.source) === term.source,
  );
  if (at >= 0) library.entries[at] = term;
  else if (library.entries.length >= 1000) throw new Error(w().libraryFull);
  else library.entries.push(term);
  library.enabled = true;
  if (libraries.length > 50) throw new Error(w().libraryFull);
  save(libraries);
}

function Field(props: {
  testID: string;
  label: string;
  value: string;
  onSave: (value: string) => void;
}) {
  const draft = signal(props.value);
  const commit = () => draft() !== props.value && props.onSave(draft());
  return (
    <Input
      testID={props.testID}
      value={draft()}
      placeholder={props.label}
      accessibilityLabel={props.label}
      onChange={(event) => draft.set(event.value)}
      onBlur={commit}
      onSubmit={commit}
      style={{
        flex: 1,
        height: 24,
        paddingHorizontal: 6,
        borderRadius: 6,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().control,
        fontSize: 12,
        color: colors.text,
      }}
    />
  );
}

function Library(props: { library: () => Glossary; position: () => number }) {
  const id = () => props.library().id;
  return (
    <View
      testID={`glossary-${props.position()}`}
      style={{
        gap: 8,
        padding: 10,
        borderRadius: 12,
        borderCurve: 'continuous',
        borderWidth: 1,
        borderColor: palette().border,
        backgroundColor: palette().card,
      }}
    >
      <View class="flex-row items-center" style={{ gap: 8 }}>
        <Field
          testID={`glossary-${props.position()}-name`}
          label={w().libraryName}
          value={props.library().name}
          onSave={(name) => update(id(), (library) => ({ ...library, name }))}
        />
        <Toggle
          testID={`glossary-${props.position()}-enabled`}
          label={w().enabled}
          checked={props.library().enabled}
          onChange={(enabled) => update(id(), (library) => ({ ...library, enabled }))}
        />
        <Button
          testID={`glossary-${props.position()}-remove`}
          label={w().removeLibrary}
          onPress={() => save(preferences().glossaries.filter((library) => library.id !== id()))}
        />
      </View>
      <If when={!props.library().entries.length}>
        <Muted>{w().noEntries}</Muted>
      </If>
      <Each of={props.library().entries} key="index">
        {(entry, index) => (
          <View class="flex-row items-center" style={{ gap: 6 }}>
            <Field
              testID={`glossary-${props.position()}-source-${index()}`}
              label={w().source}
              value={entry().source}
              onSave={(source) =>
                update(id(), (library) => ({
                  ...library,
                  entries: library.entries.map((item, at) =>
                    at === index() ? { ...item, source } : item,
                  ),
                }))
              }
            />
            <Text style={{ fontSize: 12, color: colors.secondary }}>→</Text>
            <Field
              testID={`glossary-${props.position()}-target-${index()}`}
              label={w().target}
              value={entry().target}
              onSave={(target) =>
                update(id(), (library) => ({
                  ...library,
                  entries: library.entries.map((item, at) =>
                    at === index() ? { ...item, target } : item,
                  ),
                }))
              }
            />
            <Button
              testID={`glossary-${props.position()}-remove-${index()}`}
              label={w().removeEntry}
              onPress={() =>
                update(id(), (library) => ({
                  ...library,
                  entries: library.entries.filter((_, at) => at !== index()),
                }))
              }
            />
          </View>
        )}
      </Each>
      <View class="flex-row">
        <Button
          testID={`glossary-${props.position()}-add`}
          label={w().addEntry}
          disabled={props.library().entries.length >= 1000}
          onPress={() =>
            update(id(), (library) => ({
              ...library,
              entries: [...library.entries, { source: '', target: '' }],
            }))
          }
        />
      </View>
    </View>
  );
}

/** Settings › Translation Behavior › Terminology glossary: Electron's `GlossarySettings.vue`.
 * Enabled libraries' terms go with every paragraph translation (`glossary` of
 * `/api/translate`); a change makes new translation jobs, as the cache keys include them. */
export function GlossarySection() {
  return (
    <View style={{ gap: 10 }}>
      <Row label={w().heading}>
        <Button
          testID="glossary-add"
          label={w().addLibrary}
          disabled={preferences().glossaries.length >= 50}
          onPress={() =>
            save([
              ...preferences().glossaries,
              { id: newId(), name: w().newLibrary, enabled: true, entries: [] },
            ])
          }
        />
      </Row>
      <Muted>{w().description}</Muted>
      <If when={!preferences().glossaries.length}>
        <Muted>{w().empty}</Muted>
      </If>
      <Each of={preferences().glossaries} key={(library) => library.id}>
        {(library, index) => <Library library={library} position={index} />}
      </Each>
    </View>
  );
}
