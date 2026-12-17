/** The translation languages and the chosen target language, kept with the
 * other preferences in `settings/preferences.ts`. */
export { LANGUAGES, targetLanguage } from './settings/preferences';
export { chooseTargetLanguage, loadPreferences as loadTargetLanguage } from './settings/apply';
