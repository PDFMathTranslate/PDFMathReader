import {
  Clipboard,
  computed,
  createMotion,
  effect,
  Overlay,
  resource,
  signal,
  Text,
  untracked,
  View,
} from 'nsh';
import type { ViewRef } from 'nsh';
import { errorMessage, translationVersions } from '../backend';
import { LANGUAGES, preferences, setPreference } from '../settings/preferences';
import { colors, overlayGlass } from '../shell/theme';
import { glassStyle, popoverIn } from '../ui-glass';
import { engineSelectable } from './engines';
import {
  backendDocument,
  chooseParagraphVersion,
  pageTranslation,
  retranslateParagraph,
} from './scheduler';
import { selectedParagraph, serviceHistory, type ParagraphDetail } from './state';
import { engineLabel, tr } from './strings';

function languageLabel(name: string): string {
  return LANGUAGES.find((entry) => entry.name === name)?.label ?? name;
}

function SmallButton(props: {
  testID: string;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !!props.disabled }}
      onPress={() => !props.disabled && props.onPress()}
      style={{
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 7,
        opacity: props.disabled ? 0.5 : 1,
        backgroundColor: props.primary ? colors.accent : overlayGlass.hover,
      }}
    >
      <Text style={{ fontSize: 12, color: props.primary ? '#ffffff' : overlayGlass.text }}>
        {props.label}
      </Text>
    </View>
  );
}

function Heading(props: { children: string }) {
  return (
    <Text style={{ fontSize: 11, fontWeight: '600', color: overlayGlass.secondary }}>
      {props.children}
    </Text>
  );
}

/** Electron's paragraph comparison panel (`ParagraphDetails.vue`), grown into the paragraph's
 * details: the original and the translation side by side in a column, the translations the
 * paragraph had this session (service, model, cache) to switch between, the service's last
 * outcome, the document's other cached versions (kernel and language) to switch to, and Copy
 * and Retranslate. It opens next to the paragraph `anchor` and closes on Escape or a press
 * outside. */
export function ParagraphDetails(props: { detail: () => ParagraphDetail; anchor: () => ViewRef }) {
  const detail = props.detail;
  const close = () => selectedParagraph.set(null);
  const side = signal<'top' | 'bottom' | 'left' | 'right'>('bottom');
  const motion = createMotion({ initial: { opacity: 0 } });
  effect(() => {
    const spec = popoverIn(side());
    untracked(() => void motion.play(spec));
  });
  const page = computed(() => pageTranslation(detail()));
  const versions = () => page()?.versions?.[detail().id] ?? [];
  const chosen = () => page()?.chosen?.[detail().id] ?? versions().length - 1;
  const busy = () => page()?.retranslating?.includes(detail().id) ?? false;
  const error = signal<string | null>(null);
  const copied = signal<string | null>(null);
  const copy = (text: string, which: string) =>
    void Clipboard.writeText(text).then(
      () => copied.set(which),
      (reason: unknown) => error.set(errorMessage(reason)),
    );
  const retranslate = () => {
    error.set(null);
    retranslateParagraph(detail()).catch((reason: unknown) => error.set(errorMessage(reason)));
  };
  const documentVersions = resource(
    () => detail().docId,
    async (docId) => translationVersions(await backendDocument(docId)),
  );
  const otherVersions = computed(() =>
    (documentVersions() ?? []).filter(
      (version) =>
        version.engine !== preferences().engine ||
        version.language !== preferences().targetLanguage,
    ),
  );
  const shownTranslation = () => page()?.translations[detail().id] ?? detail().translation;
  const lastOutcome = () => {
    const service = versions()[chosen()]?.service;
    return service ? serviceHistory()[service] : undefined;
  };
  return (
    <Overlay
      anchor={props.anchor()}
      placement="bottom"
      align="start"
      offset={8}
      margin={12}
      onPosition={(event) => side.set(event.placement)}
      onCancel={close}
      onPressOutside={close}
    >
      <View
        testID="paragraph-details"
        accessibilityLabel={tr('paragraphComparison')}
        style={{ ...glassStyle('popover'), width: 360, padding: 14, gap: 10, ...motion.style }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <Text style={{ flex: 1, fontSize: 13, fontWeight: '600', color: overlayGlass.text }}>
            {tr('paragraphTitle')}
          </Text>
          <Text style={{ fontSize: 11, color: overlayGlass.secondary, marginRight: 8 }}>
            {copied() ? tr('copied') : tr('page', { page: detail().index + 1 })}
          </Text>
          <SmallButton testID="paragraph-details-close" label={tr('close')} onPress={close} />
        </View>
        <Heading>{tr('original')}</Heading>
        <Text
          testID="paragraph-original"
          style={{ fontSize: 13, color: overlayGlass.text, maxHeight: 160 }}
        >
          {detail().original}
        </Text>
        <Heading>{tr('translation')}</Heading>
        <Text
          testID="paragraph-translation"
          style={{ fontSize: 13, color: overlayGlass.text, maxHeight: 160 }}
        >
          {shownTranslation()}
        </Text>
        <If when={versions().length > 0}>
          <Heading>{tr('versions')}</Heading>
          <Each of={versions()} key="index">
            {(version, index) => (
              <View
                testID={`paragraph-version-${index()}`}
                role="button"
                accessibilityState={{ selected: index() === chosen() }}
                onPress={() => chooseParagraphVersion(detail(), index())}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 7,
                  backgroundColor: index() === chosen() ? overlayGlass.hover : 'transparent',
                }}
                hoverStyle={{ backgroundColor: overlayGlass.hover }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    color: index() === chosen() ? colors.accent : overlayGlass.text,
                  }}
                >
                  {index() === chosen() ? '✓' : ' '}
                </Text>
                <Text style={{ flex: 1, fontSize: 12, color: overlayGlass.text, numberOfLines: 1 }}>
                  {`${tr('versionLine', { service: version().service || '—', model: version().model || '—' })}${version().cached ? ` · ${tr('cached')}` : ''}`}
                </Text>
                <Text style={{ fontSize: 11, color: overlayGlass.secondary }}>
                  {new Date(version().at).toLocaleTimeString()}
                </Text>
              </View>
            )}
          </Each>
        </If>
        <If when={lastOutcome()}>
          {(outcome) => (
            <Text
              testID="paragraph-service-outcome"
              style={{
                fontSize: 11,
                color: outcome().status === 'error' ? '#d70015' : overlayGlass.secondary,
              }}
            >
              {`${outcome().status === 'error' ? tr('serviceError') : tr('serviceOk')} · ${new Date(outcome().updatedAt).toLocaleTimeString()}`}
            </Text>
          )}
        </If>
        <If when={otherVersions().length > 0}>
          <Heading>{tr('documentVersions')}</Heading>
          <Each of={otherVersions()} key={(version) => `${version.engine}:${version.language}`}>
            {(version) => (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={{ flex: 1, fontSize: 12, color: overlayGlass.text, numberOfLines: 1 }}>
                  {[
                    engineLabel(version().engine),
                    languageLabel(version().language),
                    version().service,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
                <SmallButton
                  testID={`document-version-${version().engine}-${version().language}`}
                  label={tr('useVersion')}
                  disabled={!engineSelectable(version().engine)}
                  onPress={() => {
                    setPreference('engine', version().engine);
                    if (LANGUAGES.some((entry) => entry.name === version().language))
                      setPreference('targetLanguage', version().language);
                    close();
                  }}
                />
              </View>
            )}
          </Each>
        </If>
        <If when={error()}>
          <Text style={{ fontSize: 11, color: '#d70015' }}>{error() ?? ''}</Text>
        </If>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <View style={{ flex: 1 }} />
          <SmallButton
            testID="paragraph-copy-original"
            label={tr('copyOriginal')}
            onPress={() => copy(detail().original, 'original')}
          />
          <SmallButton
            testID="paragraph-copy-translation"
            label={tr('copyTranslation')}
            onPress={() => copy(shownTranslation(), 'translation')}
          />
          <SmallButton
            testID="paragraph-retranslate"
            primary
            disabled={busy()}
            label={busy() ? tr('retranslating') : tr('retranslate')}
            onPress={retranslate}
          />
        </View>
      </View>
    </Overlay>
  );
}
