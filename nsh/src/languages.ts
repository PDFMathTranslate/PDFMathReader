import { signal, Storage } from 'nsh';

/** Target languages, by the names the backend's translation routes take. */
export const LANGUAGES = [
  { name: 'Simplified Chinese', label: '简体中文' },
  { name: 'Traditional Chinese', label: '繁體中文' },
  { name: 'Japanese', label: '日本語' },
  { name: 'Korean', label: '한국어' },
  { name: 'English', label: 'English' },
  { name: 'French', label: 'Français' },
  { name: 'German', label: 'Deutsch' },
  { name: 'Spanish', label: 'Español' },
] as const;

const KEY = 'targetLanguage';

export const targetLanguage = signal<string>(LANGUAGES[0].name);

export async function loadTargetLanguage(): Promise<void> {
  const saved = await Storage.getItem(KEY);
  if (saved && LANGUAGES.some((language) => language.name === saved)) targetLanguage.set(saved);
}

export function chooseTargetLanguage(name: string): void {
  targetLanguage.set(name);
  void Storage.setItem(KEY, name);
}
