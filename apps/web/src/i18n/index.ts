import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import fr from './fr/index.ts';
import { getPreferences, type Language } from '../lib/preferences.ts';

/**
 * French is the default and the fallback, so it ships in the main bundle.
 * English is a separate chunk, loaded only when someone picks it.
 */
declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: { translation: typeof fr };
  }
}

void i18n.use(initReactI18next).init({
  resources: { fr: { translation: fr } },
  lng: 'fr',
  fallbackLng: 'fr',
  supportedLngs: ['fr', 'en'],
  interpolation: { escapeValue: false }, // React escapes
  returnNull: false,
  initAsync: false,
});

/** Load a language's catalogue if needed, then switch to it. */
export async function loadLanguage(lang: Language): Promise<void> {
  if (lang === 'en' && !i18n.hasResourceBundle('en', 'translation')) {
    const en = (await import('./en/index.ts')).default;
    i18n.addResourceBundle('en', 'translation', en, true, true);
  }
  await i18n.changeLanguage(lang);
}

/** Before the first render: the saved language (no flash of French for English users). */
export function initLanguage(): Promise<void> {
  return loadLanguage(getPreferences().language);
}

export default i18n;
