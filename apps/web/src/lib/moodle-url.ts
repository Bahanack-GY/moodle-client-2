/**
 * Moodle's own pages (forgot password, open my profile) open in the system
 * browser. The base URL is app configuration (VITE_MOODLE_URL), never shown
 * on screen (tweak T2). Without configuration the links are hidden.
 */
export function moodleUrl(path: string): string | null {
  const base = import.meta.env.VITE_MOODLE_URL ?? (import.meta.env.DEV ? 'http://localhost:8080' : undefined);
  if (!base) return null;
  return `${base.replace(/\/$/, '')}${path}`;
}
