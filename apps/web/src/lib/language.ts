import { loadLanguage } from '../i18n/index.ts';
import { setPreferences, type Language } from './preferences.ts';

/** Persist the UI language and switch to it (loads the catalogue if needed). */
export function setLanguage(lang: Language) {
  setPreferences({ language: lang });
  void loadLanguage(lang);
}
