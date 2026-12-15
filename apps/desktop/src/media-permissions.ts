/**
 * What the renderer may ask Chromium for (ADR-010), kept free of Electron so it
 * can be unit-tested. Electron grants EVERY permission by default; main.ts
 * installs handlers that only let the app's own origin use these.
 */
export const ALLOWED_PERMISSIONS: ReadonlySet<string> = new Set([
  'media', // microphone + camera (calls)
  'display-capture', // screen sharing (calls); the source is picked in main.ts
  'speaker-selection', // choose the audio output in a call
  'fullscreen', // video fullscreen
  'clipboard-sanitized-write', // "copy" buttons
]);

export function originOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const o = new URL(url).origin;
    return o === 'null' ? null : o;
  } catch {
    return null;
  }
}

/** Allow `permission` only for the app's own pages (never a page navigated to, an iframe of another origin...). */
export function isPermissionAllowed(permission: string, requestingUrl: string | null | undefined, appOrigin: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission) && originOf(requestingUrl) === appOrigin;
}

export interface CaptureSource {
  id: string;
  name: string;
}

/**
 * The choices offered by the "Partager l'écran" picker: whole screens first,
 * then windows (not the app's own window), at most `max` in total.
 */
export function captureChoices<T extends CaptureSource>(sources: T[], ownWindowTitle: string, max = 6): { source: T; label: string }[] {
  const screens = sources.filter((s) => s.id.startsWith('screen:'));
  const windows = sources.filter((s) => s.id.startsWith('window:') && s.name.trim() && s.name !== ownWindowTitle);
  const out = screens.map((s, i) => ({ source: s, label: screens.length === 1 ? 'Écran entier' : `Écran ${i + 1}` }));
  for (const w of windows) out.push({ source: w, label: w.name.length > 40 ? `${w.name.slice(0, 39)}…` : w.name });
  return out.slice(0, max);
}
