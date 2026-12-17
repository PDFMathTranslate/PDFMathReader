import { View } from 'nsh';
import { BIONIC_FIXED_LENGTH, type BionicReadingMode } from '../../aids/bionic';
import { readingAids, setReadingAid } from '../../aids/preferences';
import { type AidsKey, at } from '../../aids/strings';
import type { ReadingAidPreferences } from '../../aids/options';
import {
  Muted,
  PopUp,
  Row,
  Section,
  SettingsSlider,
  SubOption,
  TextField,
  Toggle,
} from '../controls';

type FlagKey = {
  [K in keyof ReadingAidPreferences]: ReadingAidPreferences[K] extends boolean ? K : never;
}[keyof ReadingAidPreferences];

const INFORMATION_GROUPS = [
  'emphasizeResearchFindings',
  'emphasizeOrdinals',
  'emphasizeKeyVerbs',
  'emphasizeLogicalConnectives',
] as const;

/** A switch row for one reading-aid flag, dimmed and inert when `disabled`. */
function Flag(props: { setting: FlagKey; label: string; disabled?: boolean; testID: string }) {
  return (
    <View
      style={{
        opacity: props.disabled ? 0.45 : 1,
        pointerEvents: props.disabled ? 'none' : 'auto',
      }}
    >
      <Row label={props.label}>
        <Toggle
          testID={props.testID}
          label={props.label}
          checked={readingAids()[props.setting]}
          onChange={(checked) => setReadingAid(props.setting, checked)}
        />
      </Row>
    </View>
  );
}

/** Settings › General › Emphasis, as Electron's: topic sentences, information emphasis and
 * its four groups, bionic reading, document-specific terms (TF-IDF), and the Ultra fast
 * translation font. */
export function ReadingAidsSection() {
  const bionicItems = () => [
    { value: 'off', title: at('bionicReadingOff') },
    { value: 'fixed', title: at('bionicReadingFixed') },
    { value: 'root', title: at('bionicReadingRoot') },
  ];
  return (
    <>
      <Section title={at('emphasis')}>
        <Flag
          testID="aids-topic-sentences"
          setting="emphasizeTopicSentences"
          label={at('emphasizeTopicSentences')}
        />
        <Muted>{at('emphasizeTopicSentencesHint')}</Muted>
        <Flag
          testID="aids-information"
          setting="emphasizeInformation"
          label={at('emphasizeInformation')}
        />
        <Muted>{at('emphasizeInformationHint')}</Muted>
        <SubOption>
          {INFORMATION_GROUPS.map((key) => (
            <View style={{ gap: 2 }}>
              <Flag
                testID={`aids-${key}`}
                setting={key}
                label={at(key)}
                disabled={!readingAids().emphasizeInformation}
              />
              <Muted>{at(`${key}Examples` as AidsKey)}</Muted>
            </View>
          ))}
        </SubOption>
        <Row label={at('bionicReading')}>
          <PopUp
            testID="aids-bionic-reading"
            label={at('bionicReading')}
            items={bionicItems()}
            value={readingAids().bionicReading}
            width={180}
            onChange={(value) => setReadingAid('bionicReading', value as BionicReadingMode)}
          />
        </Row>
        <Muted>{at('bionicReadingHint')}</Muted>
        <SubOption>
          <Flag
            testID="aids-bionic-original-only"
            setting="bionicOriginalOnly"
            label={at('bionicOriginalOnly')}
            disabled={readingAids().bionicReading === 'off'}
          />
          <SettingsSlider
            testID="aids-bionic-length"
            label={at('bionicFixedLength')}
            value={readingAids().bionicFixedLength}
            min={BIONIC_FIXED_LENGTH.min}
            max={BIONIC_FIXED_LENGTH.max}
            disabled={readingAids().bionicReading !== 'fixed'}
            onChange={(value) => setReadingAid('bionicFixedLength', Math.round(value))}
          />
        </SubOption>
        <Flag testID="aids-tfidf" setting="tfidfWeightingEnabled" label={at('tfidf')} />
        <Muted>{at('tfidfHint')}</Muted>
      </Section>
    </>
  );
}

/** Electron's `UltraFastFontSettings.vue`, shown in Advanced Settings › Mode settings while the
 * Ultra fast kernel is chosen: Use serif fonts and Specify a font. */
export function UltraFastFontRows() {
  return (
    <View style={{ marginTop: -4 }}>
      <Flag testID="aids-ultra-fast-serif" setting="ultraFastSerif" label={at('ultraFastSerif')} />
      <View style={{ height: 3 }} />
      <Muted>{at('ultraFastSerifHint')}</Muted>
      <View style={{ height: 13 }} />
      <TextField
        testID="aids-ultra-fast-font"
        label={at('ultraFastFont')}
        value={readingAids().ultraFastFont}
        placeholder={at('ultraFastFontPlaceholder')}
        stacked
        onSave={(value) => setReadingAid('ultraFastFont', value.trim())}
      />
      <View style={{ height: 7 }} />
      <Muted>{at('ultraFastFontHint')}</Muted>
    </View>
  );
}
