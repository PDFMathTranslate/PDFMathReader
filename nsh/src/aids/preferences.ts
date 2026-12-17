import { computed } from 'nsh';
import { preferences, setPreference } from '../settings/preferences';
import type { BionicOptions } from './bionic';
import type { InformationGroups } from './emphasis';
import type { ReadingAidPreferences } from './options';

/** The reading aids' settings now. */
export const readingAids = computed(() => preferences().readingAids);

/** Changes one reading-aid setting and saves the preferences. */
export function setReadingAid<K extends keyof ReadingAidPreferences>(
  key: K,
  value: ReadingAidPreferences[K],
): void {
  setPreference('readingAids', { ...preferences().readingAids, [key]: value });
}

/** Bionic reading's mode and length. */
export const bionicOptions = computed<BionicOptions>(() => ({
  mode: readingAids().bionicReading,
  fixedLength: readingAids().bionicFixedLength,
}));

/** The information groups switched on, `null` while information emphasis is off. */
export const informationGroups = computed<InformationGroups | null>(() => {
  const aids = readingAids();
  if (!aids.emphasizeInformation) return null;
  return {
    research: aids.emphasizeResearchFindings,
    ordinals: aids.emphasizeOrdinals,
    verbs: aids.emphasizeKeyVerbs,
    logic: aids.emphasizeLogicalConnectives,
  };
});
