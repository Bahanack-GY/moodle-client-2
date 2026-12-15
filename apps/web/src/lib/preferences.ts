/**
 * Device-level UI preferences (theme, language, reduced motion), persisted in
 * localStorage. Not secrets, so plain storage is fine. Applied before the first
 * render (main.tsx) to avoid a flash of the wrong theme.
 */
import { useSyncExternalStore } from 'react';

export type ThemePref = 'light' | 'dark' | 'system';
export type Language = 'fr' | 'en';

export interface Preferences {
  theme: ThemePref;
  language: Language;
  reduceMotion: boolean;
  autoSync: boolean;
  syncFrequency: 5 | 15 | 30;
  wifiOnly: boolean;
}

const KEY = 'mc:prefs';
const DEFAULTS: Preferences = {
  theme: 'system',
  language: 'fr',
  reduceMotion: false,
  autoSync: true,
  syncFrequency: 5,
  wifiOnly: false,
};

function read(): Preferences {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Preferences>) };
  } catch {
    return { ...DEFAULTS };
  }
}

let current: Preferences = typeof localStorage !== 'undefined' ? read() : { ...DEFAULTS };
const listeners = new Set<() => void>();

export function getPreferences(): Preferences {
  return current;
}

export function setPreferences(patch: Partial<Preferences>) {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage unavailable: keep in memory */
  }
  applyDocumentPreferences();
  listeners.forEach((l) => l());
}

export function subscribePreferences(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribePreferences, getPreferences, getPreferences);
}

/** For tests. */
export function resetPreferences(p: Partial<Preferences> = {}) {
  current = { ...DEFAULTS, ...p };
  applyDocumentPreferences();
  listeners.forEach((l) => l());
}

function systemDark(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
}

export function resolvedTheme(p: Preferences = current): 'light' | 'dark' {
  return p.theme === 'system' ? (systemDark() ? 'dark' : 'light') : p.theme;
}

export function applyDocumentPreferences() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', resolvedTheme() === 'dark');
  root.classList.toggle('reduce-motion', current.reduceMotion);
  root.lang = current.language;
}

let mediaBound = false;
export function bindSystemTheme() {
  if (mediaBound || typeof window === 'undefined' || !window.matchMedia) return;
  mediaBound = true;
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (current.theme === 'system') {
      applyDocumentPreferences();
      listeners.forEach((l) => l());
    }
  });
}
